/*
 * The Exposure of an object store: a host name served by the cluster's
 * ingress controller and routed to the store's gateways, through an
 * Ingress `s3-<store>` in the store's namespace that the CephObjectStore
 * owns. Pure: plain objects in, plain objects out, no API calls.
 *
 * It answers which ingress domain and class are k4all's, the Exposures of a
 * store (Cairn's, made by hand, shared) with their TLS read back, the
 * default host, the Expose and Change form's state (prefill, problems,
 * warnings, TLS choices from cert-manager's issuers, extra annotations),
 * the Ingress to create, the Ingress after a change (patched field by
 * field), a host under an older k4all ingress domain, the state of an
 * issuer's certificate, and what creating, changing, removing an Exposure
 * or deleting the store means. Virtual-host style buckets add a rule for
 * `*.<host>` and list the host, with the Service's in-cluster names, in the
 * store's accepted host names (hosting.dnsNames); a change that touches
 * both the store and the Ingress is two change previews in a row, in the
 * order the plans say.
 * Once that list is set RGW refuses every host it does not name: an
 * Exposure of any kind with a host missing gets a warning, and "Add" lists
 * its missing hosts, and only them (one preview, on the store).
 * Cairn never adds a redirect, nor anything that makes the router
 * TLS-only. The store's advertised endpoint is never touched (ADR-0001).
 */

import { HIDDEN_ANNOTATIONS } from './diff';
import { rgwServiceName, storeInfo } from './object';
import { updatePatch } from './patch';
import { Obj } from './types';

/* ---------------------------------------------- k4all's ingress domain */

/** On Headlamp's Ingress, the host the k4all operator gave the dashboard: always `dashboard.<ingress domain>` (k4all ADR-0013). */
const K4ALL_DASHBOARD_HOST = 'k4all.magesgate.com/dashboard-host';
const DASHBOARD_PREFIX = 'dashboard.';
/** Headlamp's Ingress, which the k4all operator annotates: named after the Helm release, in the namespace k4all runs Headlamp in (headlamp by default). */
const K4ALL_HEADLAMP_INGRESS = 'headlamp';
/** k4all's IngressClass when the operator does not publish it (operators up to v0.7.2). */
const K4ALL_CLASS = 'traefik';

export interface K4allIngress {
  /** k4all's ingress domain: routes on its ingress controller are named `<name>.<domain>`. Null when unknown or not on k4all. */
  domain: string | null;
  /** k4all's IngressClass; null when not on k4all. */
  className: string | null;
}

/** A DNS name an Ingress rule's host can end with, or null. */
const domainName = (s: unknown): string | null => (typeof s === 'string' && s && !hostProblem(s) ? s : null);

/** The ingress domain inside the dashboard host on Headlamp's Ingress: the host without `dashboard.`. */
function dashboardDomain(ingresses: Obj[]): string | null {
  for (const i of ingresses) {
    if (i.metadata.name !== K4ALL_HEADLAMP_INGRESS) continue;
    const host = i.metadata.annotations?.[K4ALL_DASHBOARD_HOST] ?? '';
    const domain = host.startsWith(DASHBOARD_PREFIX) ? domainName(host.slice(DASHBOARD_PREFIX.length)) : null;
    if (domain) return domain;
  }
  return null;
}

/**
 * Which domain and class are k4all's. Everything that needs them reads
 * them here. The operator publishes both in its ClusterConfig status
 * (status.ingress.domain and .className, k4all-operator#129); Cairn never
 * builds a nip.io name itself (k4all ADR-0013). An operator that does not
 * publish them (up to v0.7.2, or no ingress IP found), or a ClusterConfig
 * Cairn cannot read (null): the dashboard host on Headlamp's Ingress
 * without `dashboard.`, and the class `traefik`. Each field falls back on
 * its own.
 */
export function k4allIngress(o: { k4all: boolean; clusterConfig?: Obj | null; ingresses: Obj[] }): K4allIngress {
  if (!o.k4all) return { domain: null, className: null };
  const published = o.clusterConfig?.status?.ingress;
  const className = typeof published?.className === 'string' && published.className ? published.className : K4ALL_CLASS;
  return { domain: domainName(published?.domain) ?? dashboardDomain(o.ingresses), className };
}

/* ---------------------------------------------- the Exposures of a store */

/** Cairn's Exposure of a store is the Ingress `s3-<store>`; the default host starts the same way. */
export const exposureName = (storeName: string) => `s3-${storeName}`;

/**
 * How the Exposure came about. Cairn's: the store owns the Ingress. Made
 * by hand: someone else's Ingress that routes only to the store. Shared:
 * it also routes to other Services, so Cairn only shows it (a change could
 * break the other Services).
 */
export type ExposureKind = 'cairn' | 'handMade' | 'shared';

export interface Exposure {
  ingress: Obj;
  kind: ExposureKind;
  /** The host it serves the store on (the first, when there are several); empty when it serves any host. */
  host: string;
  /** spec.ingressClassName; empty when the Ingress names no class. */
  className: string;
  /** The Exposed endpoints: http:// and https:// on each host, with the path when it is not `/`. */
  endpoints: string[];
  /** Where https:// gets its certificate, read back from the Ingress. */
  tls: Tls;
  /** Virtual-host style buckets: a rule for `*.<host>` to the store, so `<bucket>.<host>` reaches it too. */
  virtualHost: boolean;
}

/* ------------------------------------------------------------ TLS */

/** cert-manager's annotations that name the issuer of an Ingress's certificates (ingress-shim). */
const A_CLUSTER_ISSUER = 'cert-manager.io/cluster-issuer';
const A_ISSUER = 'cert-manager.io/issuer';

/** A cert-manager issuer: cluster-wide, or in the store's namespace. */
export interface IssuerRef {
  kind: 'ClusterIssuer' | 'Issuer';
  name: string;
}

/**
 * Where https:// gets its certificate. `controller`: no TLS section, the
 * ingress controller's own certificate. `issuer`: cert-manager's annotation
 * and a TLS section, so cert-manager issues it into the section's Secret.
 * `secret`: a TLS section whose Secret comes from elsewhere (only read back
 * from an Ingress made by hand; Cairn never offers it).
 */
export type Tls = { mode: 'controller' } | { mode: 'issuer'; issuer: IssuerRef } | { mode: 'secret'; secretName: string };

const CONTROLLER_TLS: Tls = { mode: 'controller' };

/** The annotations Cairn manages on its Exposure: the issuer of the TLS choice. */
const TLS_ANNOTATIONS = [A_CLUSTER_ISSUER, A_ISSUER];

/** The annotation that hands the TLS section to cert-manager's issuer; none for the controller's certificate or a Secret. */
const issuerAnnotations = (tls: Tls | undefined): Record<string, string> =>
  tls?.mode === 'issuer' ? { [tls.issuer.kind === 'ClusterIssuer' ? A_CLUSTER_ISSUER : A_ISSUER]: tls.issuer.name } : {};

/** The Secret cert-manager issues an Exposure's certificate into: `s3-<store>-tls` for Cairn's. */
const tlsSecretName = (ingressName: string) => `${ingressName}-tls`;

/** The wildcard host that serves buckets as `<bucket>.<host>` (virtual-host style). */
const wildcard = (host: string) => `*.${host}`;

/** The hosts of the choice: the host, and `*.<host>` with virtual-host style. The Ingress's rules and its TLS entry name the same ones. */
const choiceHosts = (choice: ExposureChoice): string[] => (choice.virtualHost ? [choice.host, wildcard(choice.host)] : [choice.host]);

/** The hosts an Ingress serves (its rule hosts), wildcards included. */
const ruleHosts = (ing: Obj): string[] => ((ing.spec?.rules ?? []) as any[]).map(r => String(r?.host ?? '')).filter(Boolean);

/** The Ingress's host, its first that is not a wildcard: none before it is created or once it is deleted. */
const servedHost = (ing: Obj | undefined): string | null => (ing ? ruleHosts(ing).find(h => !h.includes('*')) ?? null : null);

/** Virtual-host style among these rule hosts: a rule for `*.<host>` next to the host's. */
const hasWildcardRule = (hosts: string[], host: string): boolean => !!host && hosts.includes(wildcard(host));

/** An Ingress made for virtual-host style: its first host has a rule for `*.<host>` too. */
const readVirtualHost = (ing: Obj): boolean => hasWildcardRule(ruleHosts(ing), servedHost(ing) ?? '');

/** The issuer cert-manager's annotation names on the Ingress, or null. */
function issuerOf(ing: Obj): IssuerRef | null {
  const a = ing.metadata.annotations ?? {};
  if (a[A_CLUSTER_ISSUER]) return { kind: 'ClusterIssuer', name: a[A_CLUSTER_ISSUER] };
  if (a[A_ISSUER]) return { kind: 'Issuer', name: a[A_ISSUER] };
  return null;
}

/** The TLS entry with a Secret that names the host; with no host, the first with a Secret. */
const tlsEntry = (ing: Obj, host?: string): { hosts?: string[]; secretName: string } | undefined =>
  ((ing.spec?.tls ?? []) as any[]).find(t => t?.secretName && (!host || (t.hosts ?? []).includes(host)));

/**
 * The certificate https:// gets on the host, as the controller and
 * cert-manager act on the Ingress: an issuer only with a TLS entry naming
 * the host (an issuer annotation alone issues nothing), for the previews.
 */
function servedTls(ing: Obj, host: string): Tls {
  return tlsEntry(ing, host) ? readTls(ing, host) : CONTROLLER_TLS;
}

/** The TLS of an Ingress for its host: the issuer annotation first, then a TLS entry with a Secret, else the controller's. */
function readTls(ing: Obj, host?: string): Tls {
  const issuer = issuerOf(ing);
  if (issuer) return { mode: 'issuer', issuer };
  const entry = tlsEntry(ing, host);
  return entry ? { mode: 'secret', secretName: String(entry.secretName) } : CONTROLLER_TLS;
}

const KIND_ORDER: ExposureKind[] = ['cairn', 'handMade', 'shared'];

/** The store owns the Ingress: Cairn made it. The uid tells a store from an earlier one of the same name. */
function ownedBy(ing: Obj, store: Obj): boolean {
  const uid = store.metadata.uid;
  return (ing.metadata.ownerReferences ?? []).some(
    r => r.kind === 'CephObjectStore' && r.name === store.metadata.name && (!uid || !r.uid || r.uid === uid) && (r.apiVersion ?? 'ceph.rook.io/').startsWith('ceph.rook.io/')
  );
}

/** Where an Ingress sends requests: host ('' for any), path and backend Service ('' for a non-Service backend). */
function routes(ing: Obj): { host: string; path: string; service: string }[] {
  const out = ((ing.spec?.rules ?? []) as any[]).flatMap(r =>
    ((r?.http?.paths ?? []) as any[]).map(p => ({ host: String(r?.host ?? ''), path: String(p?.path ?? '/'), service: String(p?.backend?.service?.name ?? '') }))
  );
  const d = ing.spec?.defaultBackend;
  if (d) out.push({ host: '', path: '/', service: String(d.service?.name ?? '') });
  return out;
}

/** The address the ingress controller wrote into the Ingress, for a rule without a host. */
const lbAddress = (ing: Obj): string => {
  const i = ((ing.status?.loadBalancer?.ingress ?? []) as any[])[0];
  return String(i?.ip || i?.hostname || '');
};

/**
 * The store's Exposures: every Ingress of the store's namespace with a
 * path (or default backend) to the store's Service, whatever the port;
 * Cairn's first. Ingresses of other namespaces cannot route to it.
 */
export function storeExposures(store: Obj, ingresses: Obj[]): Exposure[] {
  const svc = rgwServiceName(store.metadata.name);
  const out: Exposure[] = [];
  for (const ingress of ingresses) {
    if (ingress.metadata.namespace !== store.metadata.namespace) continue;
    const all = routes(ingress);
    const mine = all.filter(r => r.service === svc);
    if (!mine.length) continue;
    const kind: ExposureKind = all.some(r => r.service !== svc) ? 'shared' : ownedBy(ingress, store) ? 'cairn' : 'handMade';
    const hosts = mine.filter(r => !r.host.includes('*'));
    const endpoints = new Set<string>();
    for (const r of hosts) {
      const h = r.host || lbAddress(ingress);
      const path = r.path.replace(/\/+$/, '');
      if (h) for (const scheme of ['http', 'https']) endpoints.add(`${scheme}://${h}${path}`);
    }
    const host = hosts.find(r => r.host)?.host ?? '';
    out.push({
      ingress,
      kind,
      host,
      className: String(ingress.spec?.ingressClassName ?? ''),
      endpoints: [...endpoints],
      tls: readTls(ingress, host),
      virtualHost: hasWildcardRule(mine.map(r => r.host), host),
    });
  }
  return out.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.ingress.metadata.name.localeCompare(b.ingress.metadata.name));
}

/**
 * The Ingress the store owns in its namespace: Cairn made it, whatever it
 * routes to now (only to the store, to other Services too, or no longer to
 * the store). Null when there is none: the store band offers Expose only
 * then.
 */
export function ownedIngress(store: Obj, ingresses: Obj[]): Obj | null {
  return ingresses.find(i => i.metadata.namespace === store.metadata.namespace && ownedBy(i, store)) ?? null;
}

/**
 * Why the store cannot get Cairn's Exposure, or null. Cairn makes at most
 * one per store. The Exposure routes to the Service port named `http`,
 * which Rook adds only when the store has a gateway port (not just
 * securePort).
 */
export function exposeBlocker(store: Obj, ingresses: Obj[]): string | null {
  const n = store.metadata.name;
  const owned = ownedIngress(store, ingresses);
  if (owned) return `${n} already has Cairn's Exposure ${owned.metadata.name}`;
  const https = httpsOnly(store);
  if (https) return https;
  if (!store.metadata.uid) return 'The store was read without its uid, which the owner reference needs: reload the page';
  const held = nameHolder(store, ingresses);
  if (held) return `The Ingress ${held} already exists and is not Cairn's Exposure of ${n}: rename or remove it first`;
  return null;
}

/**
 * Why the create-store form cannot expose the store it is about to create,
 * or null. The store does not exist yet, so any Ingress named `s3-<store>`
 * in its namespace is in the way: one made by hand, or one an earlier store
 * of that name left to the garbage collector. `ingresses` null: they could
 * not be read (loading, denied, an error), so Cairn cannot tell.
 */
export function exposeOnCreateBlocker(cr: Obj, ingresses: Obj[] | null): string | null {
  if (!ingresses)
    return `Cairn could not read the Ingresses of ${cr.metadata.namespace}, so it cannot tell whether ${exposureName(
      cr.metadata.name
    )} is taken: wait a moment, or create the store without an Exposure`;
  const held = nameHolder(cr, ingresses);
  if (held) return `The Ingress ${held} already exists: remove it, or create the store without an Exposure`;
  return httpsOnly(cr);
}

/** The Exposure routes to the Service port named `http`, which Rook adds only when the store has a gateway port. */
function httpsOnly(store: Obj): string | null {
  const n = store.metadata.name;
  return Number(store.spec?.gateway?.port) ? null : `${n} serves HTTPS only: its Service ${rgwServiceName(n)} has no http port to route to. Set a gateway port on the store first`;
}

/** "namespace/name" of the Ingress that holds the name `s3-<store>` in the store's namespace. */
function nameHolder(store: Obj, ingresses: Obj[]): string | null {
  const ns = store.metadata.namespace;
  const name = exposureName(store.metadata.name);
  return ingresses.some(i => i.metadata.namespace === ns && i.metadata.name === name) ? `${ns}/${name}` : null;
}

/**
 * The certificate of an Exposure with an issuer: cert-manager's ingress-shim
 * makes a Certificate named after the TLS Secret, in the Ingress's
 * namespace, and issues into the Secret. Ready, or waiting with
 * cert-manager's reason (`failed` once an issuance failed: cert-manager
 * retries with a back-off); unknown while the Certificates cannot be read.
 */
export type CertificateState =
  | { state: 'ready'; certificate: string; notAfter: string | null }
  | { state: 'waiting'; certificate: string; reason: string; failed: boolean }
  | { state: 'unknown'; reason: string };

/** The state of the Exposure's certificate; null when no issuer makes it (the controller's certificate, a Secret made elsewhere). */
export function certificateState(x: Exposure, certificates: CertList): CertificateState | null {
  if (x.tls.mode !== 'issuer') return null;
  const entry = tlsEntry(x.ingress, x.host);
  if (!entry) return { state: 'waiting', certificate: '', reason: `No TLS section names ${x.host || 'the host'}: cert-manager issues nothing for it.`, failed: true };
  const certificate = String(entry.secretName);
  if (certificates === 'missing') return { state: 'waiting', certificate, reason: 'cert-manager is not installed: nothing issues the certificate.', failed: true };
  if (certificates === 'denied') return { state: 'unknown', reason: "Your role does not allow reading cert-manager's Certificates" };
  if (certificates === null) return { state: 'unknown', reason: 'Reading the Certificate…' };
  const here = certificates.filter(c => c.metadata.namespace === x.ingress.metadata.namespace);
  const cert = here.find(c => c.metadata.name === certificate) ?? here.find(c => c.spec?.secretName === certificate);
  if (!cert) return { state: 'waiting', certificate, reason: `cert-manager has not made the Certificate ${certificate} yet.`, failed: false };
  const conds = (cert.status?.conditions ?? []) as any[];
  const ready = conds.find(c => c?.type === 'Ready');
  const issuing = conds.find(c => c?.type === 'Issuing');
  if (ready?.status === 'True') return { state: 'ready', certificate, notAfter: cert.status?.notAfter ?? null };
  const failed = (issuing?.status === 'False' && issuing?.reason === 'Failed') || !!cert.status?.lastFailureTime;
  const reason = (failed && issuing?.message) || ready?.message || ready?.reason || issuing?.message || 'cert-manager is issuing it.';
  return { state: 'waiting', certificate, reason: String(reason), failed };
}

/* ------------------------------------------------------- the host */

/**
 * The host Cairn proposes: `s3-<store>.<domain>` under k4all's ingress
 * domain while k4all's class is selected, else none: Cairn never guesses
 * an address that may not answer.
 */
export function defaultHost(storeName: string, k4all: K4allIngress, className: string): string {
  return storeName && k4all.domain && className === k4all.className ? `${exposureName(storeName)}.${k4all.domain}` : '';
}

/** An IPv4 address in dotted form, or null. */
function ipv4(s: string): string | null {
  const parts = s.split('.');
  if (parts.length !== 4 || !parts.every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255)) return null;
  return parts.map(Number).join('.');
}

/** Ranges no public server reaches: RFC 1918, shared address space (RFC 6598), loopback, link-local. */
const PRIVATE_RANGES: [string, number][] = [
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
];

const ipNumber = (ip: string): number => ip.split('.').reduce((n, p) => n * 256 + Number(p), 0);

function isPrivateIpv4(ip: string): boolean {
  const n = ipNumber(ip);
  return PRIVATE_RANGES.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(ipNumber(base) / 2 ** (32 - bits)));
}

const LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/** Why a host cannot be an Ingress rule's host (a DNS-1123 subdomain, one name, not an address). */
function hostProblem(h: string): string | null {
  if (h.includes('*')) return 'A wildcard serves many hosts: type one host';
  if (h !== h.toLowerCase()) return 'Use lowercase letters';
  if (h.length > 253) return 'At most 253 characters';
  const labels = h.split('.');
  if (labels.some(l => !l.length)) return 'Two dots in a row, or a dot at either end';
  if (labels.some(l => l.length > 63)) return 'Each part between dots has at most 63 characters';
  if (labels.some(l => /^-|-$/.test(l))) return 'No "-" at either end of a part';
  if (labels.some(l => !LABEL.test(l))) return 'Letters, digits and "-" between dots: a host name, without http:// or a path';
  if (ipv4(h)) return 'An address is not a host name: the ingress controller routes by name';
  return null;
}

/** Which Ingress uses each host, in its rules or TLS section ("namespace/name"); `except` is not counted. */
function usedHosts(ingresses: Obj[], except?: Obj | null): Map<string, string> {
  const out = new Map<string, string>();
  for (const i of ingresses) {
    const who = `${i.metadata.namespace}/${i.metadata.name}`;
    if (except && except.metadata.namespace === i.metadata.namespace && except.metadata.name === i.metadata.name) continue;
    for (const r of i.spec?.rules ?? []) if (r?.host) out.set(String(r.host).toLowerCase(), who);
    for (const t of i.spec?.tls ?? []) for (const h of t?.hosts ?? []) out.set(String(h).toLowerCase(), who);
  }
  return out;
}

const NIP_SUFFIX = '.nip.io';

/** The form of every ingress domain k4all published before the admin could choose one (k4all-operator#131): `<IPv4>.nip.io`. */
const isEarlierK4allDomain = (domain: string): boolean => domain.endsWith(NIP_SUFFIX) && !!ipv4(domain.slice(0, -NIP_SUFFIX.length));

/**
 * A host Cairn proposed under an earlier ingress domain of k4all's,
 * `s3-<store>.<IPv4>.nip.io`, that is not under k4all's ingress domain
 * now: the host is compared with the domain, never with an IP. Any other
 * host is a name of the admin's own. Returns the warning and the host
 * under the domain, for "Update host"; null otherwise. Cairn never changes
 * the host on its own: clients are configured with it.
 */
export function staleHost(x: Exposure, storeName: string, k4all: K4allIngress): { host: string; text: string } | null {
  const prefix = `${exposureName(storeName)}.`;
  if (!k4all.domain || !x.host.startsWith(prefix)) return null;
  const under = x.host.slice(prefix.length);
  if (under === k4all.domain || !isEarlierK4allDomain(under)) return null;
  return {
    host: `${prefix}${k4all.domain}`,
    text: `${x.host} is under ${under}, but k4all's ingress domain is now ${k4all.domain}: clients outside the cluster reach the store on this host only while ${under} still leads to k4all's ingress controller. Cairn does not change it on its own, because clients are configured with this host.`,
  };
}

/** Plainly, as the Expose form says it on k4all. */
const K4ALL_CERT_NOTE =
  "https:// answers with the ingress controller's certificate. On k4all it is self-signed unless one was configured: S3 clients must skip certificate verification, or use http://.";

/* ------------------------------------------------------ the Expose form */

const A_DEFAULT_CLASS = 'ingressclass.kubernetes.io/is-default-class';
const NGINX_CONTROLLER = 'k8s.io/ingress-nginx';
const A_NGINX_SSL_REDIRECT = 'nginx.ingress.kubernetes.io/ssl-redirect';

/** One row of the extra annotations list, as typed. */
export interface AnnotationRow {
  key: string;
  value: string;
}

/** What the user set in the Expose fields; null means untouched, so the value follows the cluster. */
export interface ExposureForm {
  className: string | null;
  host: string | null;
  /** Extra annotations, merged over Cairn's on the Ingress (the user's value wins). */
  annotations?: AnnotationRow[];
  /** Where https:// gets its certificate; untouched: the controller's (Expose), the Exposure's own (Change). */
  tls?: Tls | null;
  /** Virtual-host style buckets; untouched: off (Expose), the Exposure's own (Change). */
  virtualHost?: boolean | null;
}

export const NEW_EXPOSURE: ExposureForm = { className: null, host: null, annotations: [], tls: null, virtualHost: null };

/**
 * A cert-manager list as Cairn read it: the items; 'missing' when the
 * cert-manager.io API group is not served (cert-manager is not installed);
 * 'denied' when the role may not list it; null while unknown.
 */
export type CertList = Obj[] | 'missing' | 'denied' | null;

/** What the Expose fields know about the cluster. */
export interface ExposureContext {
  /** The store, by name: in the create-store form it does not exist yet. */
  store: { name: string; namespace: string };
  /** The cluster's IngressClasses; null when the user may not list them; 'loading' until read; 'failed' when the read failed. */
  classes: Obj[] | null | 'loading' | 'failed';
  k4all: K4allIngress;
  /** Every Ingress of the cluster; null when the user may not list them cluster-wide (no duplicate check). */
  allIngresses: Obj[] | null;
  /** Change: the Ingress being changed, whose own hosts are no clash. */
  changing?: Obj | null;
  /** cert-manager's ClusterIssuers; absent while unknown (only the controller's certificate is offered then). */
  clusterIssuers?: CertList;
  /** cert-manager's Issuers of the store's namespace; absent while unknown. */
  issuers?: CertList;
}

/** The Exposure the form describes, with defaults filled in. */
export interface ExposureChoice {
  className: string;
  host: string;
  /** The extra annotations, by key (blank rows dropped). */
  annotations?: Record<string, string>;
  /** Where https:// gets its certificate; absent: the controller's (create), unchanged (Change). */
  tls?: Tls;
  /** Virtual-host style buckets (`*.<host>`); absent: off (create), unchanged (Change). */
  virtualHost?: boolean;
}

export interface ClassOption {
  name: string;
  controller: string | null;
  isDefault: boolean;
}

/** One TLS choice of the form. */
export interface TlsOption {
  tls: Tls;
  /** "Controller's certificate", "ClusterIssuer lab-ca". */
  label: string;
  /** What issues it: "CA", "self-signed", "ACME, HTTP-01"…; null when Cairn cannot tell. */
  detail: string | null;
  /** An ACME issuer (spec.acme): a public ACME server checks the name before it issues. */
  acme: boolean;
  /** An ACME issuer with a DNS-01 solver: the only kind that can issue a wildcard certificate. */
  dns01: boolean;
}

export interface ExposureView {
  choice: ExposureChoice & { tls: Tls; virtualHost: boolean };
  /** The classes to choose from, the default first. */
  classes: ClassOption[];
  /** The TLS choices: the controller's certificate first, then the Ready issuers the store can use. */
  tls: TlsOption[];
  /** What the TLS choices depend on (cert-manager missing, the role, issuers not Ready). */
  tlsHelp: string;
  /** An example for an empty host. */
  placeholder: string;
  /** What blocks the form, by field; annotations by row index. */
  problems: { className?: string; host?: string; tls?: string; annotations?: Record<number, string> };
  /** What the user should know before going on; never blocks. */
  warnings: string[];
  /** Facts about the choice (the certificate clients will see). */
  notes: string[];
}

function classOptions(classes: Obj[]): ClassOption[] {
  return classes
    .map(c => ({ name: c.metadata.name, controller: c.spec?.controller ?? null, isDefault: c.metadata.annotations?.[A_DEFAULT_CLASS] === 'true' }))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
}

const DNS_NAME = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;
const KEY_NAME = /^[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?$/;

/** Why a key cannot be an annotation key (an optional DNS prefix, `/`, and a name), or null. */
function annotationKeyProblem(key: string): string | null {
  const slash = key.lastIndexOf('/');
  const prefix = slash < 0 ? null : key.slice(0, slash);
  const name = key.slice(slash + 1);
  if (prefix !== null && (!DNS_NAME.test(prefix) || prefix.length > 253))
    return 'The prefix before "/" is a lowercase DNS name, such as traefik.ingress.kubernetes.io';
  if (name.length > 63) return 'At most 63 characters after the prefix';
  if (!KEY_NAME.test(name)) return 'Letters, digits, "-", "_" and "." after the prefix, with a letter or digit at either end';
  return null;
}

/** The listed annotations by key, and the problems by row. A blank row is skipped; an empty value is kept. */
function annotationsOf(rows: AnnotationRow[]): { annotations: Record<string, string>; problems: Record<number, string> } {
  const annotations: Record<string, string> = {};
  const problems: Record<number, string> = {};
  rows.forEach((r, i) => {
    const key = r.key.trim();
    if (!key && !r.value.trim()) return;
    const bad = !key ? 'Type the key, or remove the row' : key in annotations ? 'This key is listed twice' : annotationKeyProblem(key);
    if (bad) problems[i] = bad;
    else annotations[key] = r.value;
  });
  return { annotations, problems };
}

const sameTls = (a: Tls, b: Tls): boolean => tlsKey(a) === tlsKey(b);

/** One string per TLS choice, for a select's value. */
export const tlsKey = (t: Tls): string => (t.mode === 'issuer' ? `${t.issuer.kind}/${t.issuer.name}` : t.mode === 'secret' ? `secret/${t.secretName}` : 'controller');

const isReady = (o: Obj): boolean => ((o.status?.conditions ?? []) as any[]).some(c => c?.type === 'Ready' && c?.status === 'True');

/** What issues an issuer's certificates, in a few words. */
function issuerDetail(o: Obj): string | null {
  const spec = o.spec ?? {};
  if (spec.acme) {
    const solvers = ((spec.acme.solvers ?? []) as any[]).flatMap(x => [x?.http01 && 'HTTP-01', x?.dns01 && 'DNS-01']).filter(Boolean);
    return ['ACME', ...new Set(solvers)].join(', ');
  }
  if (spec.ca) return 'CA';
  if (spec.selfSigned) return 'self-signed';
  if (spec.vault) return 'Vault';
  if (spec.venafi) return 'Venafi';
  return null;
}

function issuerOption(kind: IssuerRef['kind'], o: Obj): TlsOption {
  const acme = o.spec?.acme;
  return {
    tls: { mode: 'issuer', issuer: { kind, name: o.metadata.name } },
    label: `${kind} ${o.metadata.name}`,
    detail: issuerDetail(o),
    acme: !!acme,
    dns01: !!acme && ((acme.solvers ?? []) as any[]).some(x => x?.dns01),
  };
}

const CONTROLLER_OPTION: TlsOption = { tls: CONTROLLER_TLS, label: "Controller's certificate", detail: null, acme: false, dns01: false };

/** The Exposure's own TLS in Change when it is not among the choices: an issuer not Ready or not found, or a Secret made elsewhere. */
function keptOption(current: Tls, issuers: (readonly [IssuerRef['kind'], Obj])[], listed: boolean): TlsOption {
  if (current.mode === 'secret') return { ...CONTROLLER_OPTION, tls: current, label: `The Secret ${current.secretName}`, detail: 'not from cert-manager' };
  if (current.mode !== 'issuer') return CONTROLLER_OPTION;
  const { kind, name } = current.issuer;
  const found = issuers.find(([k, o]) => k === kind && o.metadata.name === name)?.[1];
  if (found) return { ...issuerOption(kind, found), detail: 'not Ready' };
  return { ...CONTROLLER_OPTION, tls: current, label: `${kind} ${name}`, detail: listed ? 'not found' : null };
}

const byName = (a: Obj, b: Obj) => a.metadata.name.localeCompare(b.metadata.name);

/**
 * The TLS choices: the controller's certificate, then the Ready
 * ClusterIssuers and the Ready Issuers of the store's namespace; `current`
 * stays a choice even when it is not among them (Change). With the help
 * that says why an issuer is missing.
 */
function tlsOptions(ctx: ExposureContext, current: Tls): { options: TlsOption[]; help: string } {
  const cis = ctx.clusterIssuers ?? null;
  const nis = ctx.issuers ?? null;
  const list = (l: CertList) => (Array.isArray(l) ? l : []);
  const here = list(nis).filter(o => !o.metadata.namespace || o.metadata.namespace === ctx.store.namespace);
  const all = [...list(cis).map(o => ['ClusterIssuer', o] as const), ...here.map(o => ['Issuer', o] as const)];
  const ready = all.filter(([, o]) => isReady(o));
  const options = [
    CONTROLLER_OPTION,
    ...ready.filter(([k]) => k === 'ClusterIssuer').map(([, o]) => o).sort(byName).map(o => issuerOption('ClusterIssuer', o)),
    ...ready.filter(([k]) => k === 'Issuer').map(([, o]) => o).sort(byName).map(o => issuerOption('Issuer', o)),
  ];
  if (!options.some(o => sameTls(o.tls, current))) options.push(keptOption(current, all, Array.isArray(current.mode === 'issuer' && current.issuer.kind === 'Issuer' ? nis : cis)));
  const notReady = all.filter(([, o]) => !isReady(o)).map(([, o]) => o.metadata.name);
  const help: string[] = [];
  if (cis === 'missing' || nis === 'missing') help.push("cert-manager is not installed: https:// answers with the ingress controller's certificate.");
  else if (cis === null && nis === null) help.push("Reading cert-manager's issuers…");
  else if (cis === 'denied' && nis === 'denied') help.push("Your role does not allow listing cert-manager's issuers: ask for cairn-viewer.");
  else {
    help.push(
      ready.length
        ? 'With an issuer, cert-manager issues a certificate for the host. Cairn adds no redirect either way.'
        : `No Ready issuer for ${ctx.store.namespace}: https:// answers with the ingress controller's certificate.`
    );
    if (cis === 'denied') help.push('Your role does not allow listing ClusterIssuers.');
    if (nis === 'denied') help.push(`Your role does not allow listing the Issuers of ${ctx.store.namespace}.`);
    if (notReady.length) help.push(`Issuers that are not Ready are not offered: ${notReady.join(', ')}.`);
  }
  return { options, help: help.join(' ') };
}

/** The form's state: the choice with its defaults, and what is wrong with it. */
export function exposureView(f: ExposureForm, ctx: ExposureContext): ExposureView {
  const classes = classOptions(Array.isArray(ctx.classes) ? ctx.classes : []);
  // Change: an untouched class is the Ingress's own, none included (the default class serves it then).
  const className =
    f.className ??
    (ctx.changing ? String(ctx.changing.spec?.ingressClassName ?? '') : classes.find(c => c.isDefault)?.name ?? (classes.length === 1 ? classes[0].name : ''));
  // Change: the Ingress's class stays a choice even when the cluster does not list it.
  if (className && !classes.some(c => c.name === className)) classes.push({ name: className, controller: null, isDefault: false });
  const problems: ExposureView['problems'] = {};
  if (!className && !ctx.changing)
    problems.className =
      ctx.classes === null
        ? 'Your role does not allow listing IngressClasses: ask for cairn-viewer'
        : ctx.classes === 'loading'
        ? 'Reading the IngressClasses…'
        : ctx.classes === 'failed'
        ? 'Cairn could not read the IngressClasses: it reads them again within a minute'
        : classes.length
        ? 'Choose the IngressClass whose controller serves the host'
        : 'No IngressClass on this cluster: an ingress controller must run before a store can be exposed';
  const host = (f.host ?? defaultHost(ctx.store.name, ctx.k4all, className)).trim();
  const placeholder = `${exposureName(ctx.store.name || 'store')}.example.com`;
  const bad = host ? hostProblem(host) : `Type the host S3 clients outside the cluster will use, such as ${placeholder}`;
  if (bad) problems.host = bad;
  const listed = annotationsOf(f.annotations ?? []);
  if (Object.keys(listed.problems).length) problems.annotations = listed.problems;
  const warnings: string[] = [];
  const taken = host && ctx.allIngresses ? usedHosts(ctx.allIngresses, ctx.changing).get(host) : undefined;
  if (taken) warnings.push(`The Ingress ${taken} already uses ${host}: the ingress controller then picks which one answers.`);
  // An Ingress with a TLS section of its own (Change) does not serve the controller's certificate.
  const tls = f.tls ?? (ctx.changing ? readTls(ctx.changing) : CONTROLLER_TLS);
  const { options, help: tlsHelp } = tlsOptions(ctx, tls);
  const picked = options.find(o => sameTls(o.tls, tls));
  const ip = host ? nipAddress(host) : null;
  if (picked?.acme && tls.mode === 'issuer' && ip && isPrivateIpv4(ip))
    warnings.push(
      `${tls.issuer.name} is an ACME issuer: its ACME server must check that ${host} is yours, and it cannot. Over HTTP-01 it cannot reach ${ip}, a private address; over DNS-01 only nip.io writes records for nip.io names. The certificate will not be issued: choose another issuer, or a host in a DNS domain of your own.`
    );
  // ingress-nginx redirects http:// to https:// once an Ingress has a TLS section, which breaks a PUT on http://.
  const nginx = classes.find(c => c.name === className)?.controller === NGINX_CONTROLLER;
  if (nginx && tls.mode !== 'controller' && listed.annotations[A_NGINX_SSL_REDIRECT] !== 'false')
    warnings.push(
      `The class ${className} names the controller ${NGINX_CONTROLLER}: ingress-nginx redirects http:// to https:// by default once an Ingress has a TLS section, and a redirect breaks uploads from clients on http://. Add the annotation ${A_NGINX_SSL_REDIRECT} with the value "false" to keep http:// answering.`
    );
  const cairns = issuerAnnotations(tls);
  for (const k of TLS_ANNOTATIONS) {
    const v = listed.annotations[k];
    if (v === undefined || v === cairns[k]) continue;
    const other = TLS_ANNOTATIONS.find(o => o !== k && o in cairns);
    warnings.push(
      other
        ? `You listed ${k}: ${v}, and the TLS choice sets ${other}: the Ingress then names two issuers, so cert-manager issues nothing. Remove the row, or choose that issuer under TLS.`
        : `You listed ${k}: ${v}, which the TLS choice sets: your value wins on the Ingress. Choose the issuer under TLS instead, unless you mean it.`
    );
  }
  const notes = ctx.k4all.className && tls.mode === 'controller' ? [K4ALL_CERT_NOTE] : [];
  const virtualHost = f.virtualHost ?? (ctx.changing ? readVirtualHost(ctx.changing) : false);
  // Only a DNS-01 challenge proves a wildcard name to an ACME server.
  if (virtualHost && tls.mode === 'issuer' && picked?.acme && !picked.dns01)
    problems.tls = `${tls.issuer.name} is an ACME issuer without a DNS-01 solver: virtual-host style needs a certificate for ${wildcard(
      host || 'the host'
    )} too, and an ACME server issues a wildcard name only over DNS-01. Choose another issuer, or turn virtual-host style off.`;
  return { choice: { className, host, annotations: listed.annotations, tls, virtualHost }, classes, tls: options, tlsHelp, placeholder, problems, warnings, notes };
}

/* ------------------------------------------------------- the Ingress */

/**
 * Cairn's Exposure of the store: a rule for the host, path `/` Prefix, to
 * the store's Service on the port named `http` (so a port change on the
 * store keeps working), and with virtual-host style a second rule for
 * `*.<host>`. Owned by the store, so the garbage collector removes it with
 * the store. TLS: with the controller's certificate, no `tls` section;
 * with an issuer, cert-manager's annotation and a `tls` entry naming the
 * hosts, with the Secret `s3-<store>-tls`. Never a redirect, nothing that
 * makes it TLS-only. The user's extra annotations go on top.
 */
export function exposureIngress(store: Obj, choice: ExposureChoice): Obj {
  const name = store.metadata.name;
  // The user's annotations are merged over Cairn's, so theirs win on the same key.
  const annotations: Record<string, string> = { ...issuerAnnotations(choice.tls), ...(choice.annotations ?? {}) };
  return {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'Ingress',
    metadata: {
      name: exposureName(name),
      namespace: store.metadata.namespace,
      ownerReferences: [{ apiVersion: 'ceph.rook.io/v1', kind: 'CephObjectStore', name, uid: store.metadata.uid }],
      ...(Object.keys(annotations).length ? { annotations } : {}),
    },
    spec: {
      ingressClassName: choice.className,
      ...(choice.tls?.mode === 'issuer' ? { tls: [{ hosts: choiceHosts(choice), secretName: tlsSecretName(exposureName(name)) }] } : {}),
      rules: choiceHosts(choice).map(host => ({
        host,
        http: { paths: [{ path: '/', pathType: 'Prefix', backend: { service: { name: rgwServiceName(name), port: { name: 'http' } } } }] },
      })),
    },
  };
}

/* ---------------------------------------------------- changing it */


/**
 * The annotations the Change form lists: every one on the Ingress, so the
 * user sees and edits them all, but kubectl's copy of the object and the
 * issuer's: the TLS choice shows it (a row with its key still wins over
 * the choice).
 */
function listedAnnotations(ing: Obj): Record<string, string> {
  return Object.fromEntries(Object.entries(ing.metadata.annotations ?? {}).filter(([k]) => !HIDDEN_ANNOTATIONS.includes(k) && !TLS_ANNOTATIONS.includes(k)));
}

/**
 * The Change form of an Exposure: its host, TLS and annotations, the class
 * untouched (exposureView keeps the Ingress's own, with ExposureContext
 * .changing); `host` replaces the host ("Update host").
 */
export function changeForm(x: Exposure, host?: string): ExposureForm {
  return {
    className: null,
    host: host ?? x.host,
    annotations: Object.entries(listedAnnotations(x.ingress)).map(([key, value]) => ({ key, value })),
    tls: x.tls,
    virtualHost: x.virtualHost,
  };
}

/** On the Ingress `after`: the keys `drop` removed from its annotations, then `set` merged over them; with none left, the map goes. */
function mergeAnnotations(after: Obj, drop: string[], set: Record<string, string>): void {
  const annotations: Record<string, string> = { ...(after.metadata.annotations ?? {}) };
  for (const k of drop) delete annotations[k];
  Object.assign(annotations, set);
  if (Object.keys(annotations).length) after.metadata.annotations = annotations;
  else delete after.metadata.annotations;
}

/** `hosts` taken out of every TLS entry of the Ingress `after`: an entry left with none goes, and the section with its last entry. */
function dropTlsHosts(after: Obj, hosts: string[]): void {
  const spec = after.spec ?? {};
  if (!spec.tls) return;
  spec.tls = (spec.tls as any[]).flatMap(t => {
    const names: string[] = t?.hosts ?? [];
    if (!names.some(h => hosts.includes(h))) return [t];
    const left = names.filter(h => !hosts.includes(h));
    return left.length ? [{ ...t, hosts: left }] : [];
  });
  if (!spec.tls.length) delete spec.tls;
}

/**
 * The Ingress `after` with the TLS choice for `host`: the issuer annotation
 * swapped; for an issuer, a TLS section naming the host unless one does
 * already (its Secret is kept); for the controller's certificate, the host
 * taken out of the TLS section (entries of other hosts stay).
 */
function setTls(after: Obj, tls: Tls, host: string, choice: ExposureChoice): void {
  mergeAnnotations(after, TLS_ANNOTATIONS, issuerAnnotations(tls));
  const spec = (after.spec ??= {});
  if (tls.mode === 'issuer' && !tlsEntry(after, host)) spec.tls = [...(spec.tls ?? []), { hosts: choiceHosts(choice), secretName: tlsSecretName(after.metadata.name) }];
  if (tls.mode === 'controller') dropTlsHosts(after, [host, wildcard(host)]);
}

/**
 * Virtual-host style on the Ingress `after`: on, a rule for `*.<host>`
 * right after the host's rule, with a copy of its backends (an Ingress made
 * by hand may route by port number); off, that rule goes.
 */
function setWildcardRule(after: Obj, host: string, on: boolean): void {
  const spec = (after.spec ??= {});
  const rules: any[] = spec.rules ?? [];
  if (!on) {
    spec.rules = rules.filter(r => r?.host !== wildcard(host));
    return;
  }
  const at = rules.findIndex(r => r?.host === host);
  if (at < 0 || rules.some(r => r?.host === wildcard(host))) return;
  spec.rules = [...rules.slice(0, at + 1), { ...JSON.parse(JSON.stringify(rules[at])), host: wildcard(host) }, ...rules.slice(at + 1)];
}

/**
 * `*.<host>` in the TLS section of `after`: on with an issuer, added to the
 * entry that names the host, so cert-manager's certificate covers bucket
 * hosts too (a Secret made elsewhere is left as it is); off, taken out of
 * every entry.
 */
function setWildcardTls(after: Obj, host: string, on: boolean, issuer: boolean): void {
  if (!on) return dropTlsHosts(after, [wildcard(host)]);
  const entry = issuer ? tlsEntry(after, host) : undefined;
  if (entry && !(entry.hosts ?? []).includes(wildcard(host))) entry.hosts = [...(entry.hosts ?? []), wildcard(host)];
}

/**
 * The Ingress after Change: a copy of the live one with only what the user
 * edited changed. The class; the host, in each rule that serves it, in its
 * wildcard rule and in the TLS section, so paths, ports and certificates
 * follow; the TLS choice (the issuer annotation and the TLS section);
 * virtual-host style (the rule for `*.<host>`, and `*.<host>` in an
 * issuer's TLS entry); the annotations the form listed (a removed row is
 * removed), over Cairn's. Every other field and annotation is left as it
 * is, so the JSON Patch (with a `test` for each edited field) touches
 * nothing added by hand.
 */
export function exposureUpdate(x: Exposure, choice: ExposureChoice): Obj {
  const after: Obj = JSON.parse(JSON.stringify(x.ingress));
  const spec = (after.spec ??= {});
  if (choice.className && choice.className !== x.className) spec.ingressClassName = choice.className;
  const from = x.host;
  const to = choice.host;
  if (to && to !== from) {
    for (const r of spec.rules ?? []) {
      const h = String(r?.host ?? '');
      if (h === from) r.host = to;
      else if (from && h === wildcard(from)) r.host = wildcard(to);
    }
    if (from)
      for (const t of spec.tls ?? [])
        if (Array.isArray(t?.hosts)) t.hosts = t.hosts.map((h: string) => (h === from ? to : h === wildcard(from) ? wildcard(to) : h));
  }
  const host = to || from;
  const virtualHost = choice.virtualHost ?? x.virtualHost;
  const vhChanged = virtualHost !== x.virtualHost;
  const tlsChanged = !!choice.tls && !sameTls(choice.tls, x.tls);
  if (vhChanged) setWildcardRule(after, host, virtualHost);
  if (choice.tls && tlsChanged) setTls(after, choice.tls, host, { ...choice, host, virtualHost });
  if (vhChanged || tlsChanged) setWildcardTls(after, host, virtualHost, (choice.tls ?? x.tls).mode === 'issuer');
  // A row the user removed goes; the listed rows go on top.
  const listed = choice.annotations;
  if (listed) mergeAnnotations(after, Object.keys(listedAnnotations(x.ingress)).filter(k => !(k in listed)), listed);
  return after;
}

/** The address a nip.io host resolves to, or null. */
function nipAddress(host: string): string | null {
  const m = /^(?:.+\.)?(\d{1,3}(?:\.\d{1,3}){3})\.nip\.io$/.exec(host);
  return m ? ipv4(m[1]) : null;
}

/** "a", "a and b", "a, b and c". */
const words = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** The Secrets of the TLS entries that name the host. */
const tlsSecrets = (ing: Obj, host: string): string[] =>
  ((ing.spec?.tls ?? []) as any[]).filter(t => host && (t?.hosts ?? []).includes(host) && t?.secretName).map(t => String(t.secretName));

const issuerWords = (i: IssuerRef) => `the ${i.kind} ${i.name}`;

/** What an issuer on a final Ingress does, for the previews of Expose and of a TLS change. */
function issuedLine(ing: Obj, host: string, issuer: IssuerRef, before: Tls | null): string {
  const entry = tlsEntry(ing, host);
  const secret = entry?.secretName ?? tlsSecretName(ing.metadata.name);
  const names = words(entry?.hosts ?? [host]);
  if (before?.mode === 'issuer')
    return `cert-manager issues a new certificate for ${names} from ${issuerWords(issuer)} instead of ${issuerWords(before.issuer)}, into the Secret ${secret}.`;
  return `cert-manager issues a certificate for ${names} from ${issuerWords(issuer)} into the Secret ${secret}${
    before?.mode === 'secret' ? ', in place of the certificate it holds' : ''
  }. Until it is ready, https:// answers with the ingress controller's own certificate. Cairn adds no redirect and nothing that makes the route TLS-only.`;
}

/** What Change means, one line each, for the change preview. Read from the Ingress Change produces, so a listed annotation that wins is told as it is. */
export function changeConsequences(x: Exposure, choice: ExposureChoice): string[] {
  const from = x.host;
  const to = choice.host;
  const moved = !!to && to !== from;
  const host = to || from;
  const ip = moved ? nipAddress(to) : null;
  const after = exposureUpdate(x, choice);
  const was = servedTls(x.ingress, from);
  const tls = servedTls(after, host);
  const tlsChanged = !sameTls(tls, was);
  const secrets = moved && !tlsChanged ? tlsSecrets(x.ingress, from) : [];
  const left = tlsChanged && tls.mode === 'controller' ? tlsSecrets(x.ingress, from) : [];
  const virtualHost = choice.virtualHost ?? x.virtualHost;
  // An issuer's certificate covers *.<host> once the TLS entry lists it: adding or dropping it makes cert-manager issue again.
  const entryAfter = tlsEntry(after, host);
  const reissued =
    !tlsChanged && tls.mode === 'issuer' && !!entryAfter && (tlsEntry(x.ingress, from)?.hosts ?? []).includes(wildcard(from)) !== (entryAfter.hosts ?? []).includes(wildcard(host));
  return [
    moved &&
      `The ingress controller answers on http://${to} and https://${to}${from ? `, no longer on ${from}: clients configured with ${from} must move to the new host` : ''}.`,
    ip && `nip.io resolves ${to} to ${ip} for any client that can reach public DNS.`,
    choice.className && choice.className !== x.className && `The ingress controller of class ${choice.className} serves it instead of ${x.className || 'the default class'}.`,
    secrets.length &&
      (tls.mode === 'issuer'
        ? `The TLS section names ${to} instead of ${from}: cert-manager issues a new certificate for ${to} from ${issuerWords(tls.issuer)} into the Secret ${words(
            secrets
          )}. Until it is ready, https://${to} has no valid certificate for that name: clients that verify certificates fail for a short while.`
        : `The TLS section names ${to} instead of ${from}: the certificate in the Secret ${words(secrets)} must cover it.`),
    tlsChanged && tls.mode === 'issuer' && issuedLine(after, host, tls.issuer, was),
    tlsChanged &&
      tls.mode === 'controller' &&
      `https:// answers with the ingress controller's own certificate: the TLS section for ${host}${
        was.mode === 'issuer' ? ` and the annotation naming ${issuerWords(was.issuer)} go, and cert-manager deletes the Certificate it made` : ' goes'
      }.${left.length ? ` The TLS Secret ${words(left)} stays: delete it yourself once nothing uses it.` : ''}`,
    virtualHost &&
      !x.virtualHost &&
      `A second rule for ${wildcard(host)} serves buckets as host names too, virtual-host style: http://<bucket>.${host}. Path-style keeps working.`,
    !virtualHost && x.virtualHost && `The rule for ${wildcard(from)} goes: buckets are reached path-style only, http://${host}/<bucket>.`,
    reissued &&
      tls.mode === 'issuer' &&
      `cert-manager issues a new certificate for ${words(entryAfter?.hosts ?? [])} from ${issuerWords(tls.issuer)} into the Secret ${
        entryAfter?.secretName
      }: until it is ready, https:// has no valid certificate for ${virtualHost ? `the bucket hosts ${wildcard(host)}` : host}.`,
    x.kind === 'handMade' &&
      `${x.ingress.metadata.name} was made by hand: Cairn changes only its class, host, TLS, wildcard rule and listed annotations, and leaves every other field as it is.`,
  ].filter((l): l is string => !!l);
}

/** What Remove means, one line each, for the change preview. */
export function removeConsequences(store: Obj, x: Exposure): string[] {
  const n = store.metadata.name;
  const cluster = storeInfo(store, []).endpoints[0];
  const secrets = ((x.ingress.spec?.tls ?? []) as any[]).map(t => t?.secretName).filter(Boolean);
  const certificate = x.tls.mode === 'issuer' ? tlsEntry(x.ingress, x.host)?.secretName : undefined;
  return [
    x.endpoints.length && `The ingress controller stops serving ${words(x.endpoints)}: clients outside the cluster that use them lose the store.`,
    `${n}, its buckets and its keys stay: bucket claims and object store users keep the Cluster endpoint${cluster ? ` ${cluster}` : ''}.`,
    x.kind === 'cairn' && `Expose can give ${n} an Exposure again later.`,
    certificate && `cert-manager's Certificate ${certificate} goes with the Ingress, which owns it.`,
    secrets.length && `The TLS Secret ${words(secrets)} stays: delete it yourself once nothing uses it.`,
  ].filter((l): l is string => !!l);
}

/**
 * What deleting the store means for its Exposures, for the store deletion
 * preview: the Ingresses the store owns go with it (the garbage collector
 * follows the owner reference, whatever the kind); the others stay and
 * route to a Service that is gone. `ingresses` null: they could not be read.
 */
export function storeDeleteConsequences(store: Obj, ingresses: Obj[] | null): string[] {
  const ns = store.metadata.namespace;
  if (!ingresses) return [`Cairn could not read the Ingresses of ${ns}: an Exposure the store owns goes with it, Ingresses made by hand stay.`];
  const owned = ingresses.filter(i => i.metadata.namespace === ns && ownedBy(i, store)).map(i => i.metadata.name);
  const left = storeExposures(store, ingresses)
    .filter(x => !ownedBy(x.ingress, store))
    .map(x => `${ns}/${x.ingress.metadata.name}`);
  return [
    owned.length && `Cairn's Exposure ${owned.join(', ')} goes with the store: the store owns it, so Kubernetes deletes it after the store.`,
    left.length &&
      `Ingresses made by hand stay, routing to the Service ${rgwServiceName(store.metadata.name)} that is gone: ${left.join(', ')}. Remove them, or their paths to it, yourself.`,
  ].filter((l): l is string => !!l);
}

/** What creating the Exposure means, one line each, for the change preview. */
export function exposeConsequences(store: Obj, choice: ExposureChoice): string[] {
  const n = store.metadata.name;
  const h = choice.host;
  const cluster = storeInfo(store, []).endpoints[0];
  const ip = nipAddress(h);
  // Read from the Ingress Expose creates, so a listed annotation that wins over the TLS choice is told as it is.
  const ing = exposureIngress(store, choice);
  const tls = servedTls(ing, h);
  return [
    `The ingress controller of class ${choice.className} answers on http://${h} and https://${h} and passes every request to the Service ${rgwServiceName(n)}, port http. Buckets are reached path-style: http://${h}/<bucket>.`,
    choice.virtualHost && `A second rule for ${wildcard(h)} serves buckets as host names too, virtual-host style: http://<bucket>.${h}.`,
    ip && `nip.io resolves ${h} to ${ip} for any client that can reach public DNS.`,
    tls.mode === 'issuer'
      ? issuedLine(ing, h, tls.issuer, null)
      : "No TLS section: https:// answers with the ingress controller's own certificate, and http:// keeps answering (no redirect, which would break uploads).",
    `${n} owns the Ingress: deleting ${n} deletes it.`,
    `Bucket claims and object store users keep the Cluster endpoint${cluster ? ` ${cluster}` : ''}: give the Exposed endpoint to clients outside the cluster yourself.`,
  ].filter((l): l is string => !!l);
}

/* ------------------------------- the store's accepted host names */

/**
 * The names apps inside the cluster reach the store's Service by, which
 * Cairn lists next to an Exposure's host: once hosting.dnsNames is set, RGW
 * refuses every host it does not list (Rook adds `<svc>.<ns>.svc` itself).
 */
function inClusterNames(store: Obj): string[] {
  const svc = rgwServiceName(store.metadata.name);
  const ns = store.metadata.namespace;
  return [svc, `${svc}.${ns}`, `${svc}.${ns}.svc.cluster.local`];
}

/** The hosts the store's RGW accepts (spec.hosting.dnsNames); empty: any host. */
const dnsNamesOf = (store: Obj): string[] => ((store.spec?.hosting?.dnsNames ?? []) as unknown[]).map(String);

/** The names Rook adds to a set list itself: the Service's `<svc>.<ns>.svc`, and the advertised endpoint's name when there is one. */
function namesRookAdds(store: Obj): string[] {
  const advertised = store.spec?.hosting?.advertiseEndpoint?.dnsName;
  return [`${rgwServiceName(store.metadata.name)}.${store.metadata.namespace}.svc`, ...(advertised ? [String(advertised)] : [])];
}

/** Every host the Exposure serves the store on, each once; a wildcard is left out (RGW takes `<bucket>.<host>` from a listed host). */
function exposureHosts(store: Obj, x: Exposure): string[] {
  const svc = rgwServiceName(store.metadata.name);
  return [...new Set(routes(x.ingress).filter(r => r.service === svc && r.host && !r.host.includes('*')).map(r => r.host))];
}

/**
 * The hosts of the Exposure that RGW refuses: the store's list is set and
 * names them nowhere, nor does Rook add them. An Exposure that serves any
 * host has none to list. The store page's warning and "Add" use it.
 */
function refusedHosts(store: Obj, x: Exposure): string[] {
  const names = dnsNamesOf(store);
  return exposureHosts(store, x).filter(h => !rgwAccepts(store, names, h));
}

/**
 * RGW accepts the host with `names` as the store's list: none listed (any
 * host), listed, or a name Rook adds to a set list itself. The one test the
 * store page's warning, "Add" and the change previews share.
 */
function rgwAccepts(store: Obj, names: string[], host: string): boolean {
  return !names.length || names.includes(host) || namesRookAdds(store).includes(host);
}

/**
 * The warning on an Exposure with a host RGW refuses: the store's
 * hosting.dnsNames is set and does not list it, as for an Ingress made by
 * hand after the list was set. Every host of every kind of Exposure counts;
 * "Add" lists the missing ones (addHostStep). Null while RGW accepts every
 * host: no list, or all listed.
 */
export function refusedHostWarning(store: Obj, x: Exposure): string | null {
  const hosts = refusedHosts(store, x);
  if (!hosts.length) return null;
  const one = hosts.length === 1;
  return `RGW refuses requests for ${words(hosts)}: the hosting.dnsNames of ${store.metadata.name} is set and does not list ${
    one ? 'it' : 'them'
  }, and RGW accepts only the hosts listed there. Clients on ${words(hosts)} get errors until ${one ? 'it is' : 'they are'} listed.`;
}

/**
 * The store with its accepted host names (spec.hosting.dnsNames) changed,
 * or null when they stay as they are. `add` lists a host and, with it, the
 * Service's in-cluster names, so apps inside the cluster keep working;
 * `remove` takes a host out, and Cairn's in-cluster names too once nothing
 * else is left. Both: the new host takes the old one's place. Every other
 * entry is kept, in its order, and the advertised endpoint is never touched
 * (ADR-0001). For virtual-host style, and the create-store form.
 */
export function dnsNamesUpdate(store: Obj, change: { add?: string; remove?: string }): Obj | null {
  const before = dnsNamesOf(store);
  const cluster = inClusterNames(store);
  const at = change.remove ? before.indexOf(change.remove) : -1;
  let names = change.remove ? before.filter(n => n !== change.remove) : [...before];
  if (change.add) {
    if (!names.includes(change.add)) names.splice(at >= 0 ? at : names.length, 0, change.add);
    for (const n of cluster) if (!names.includes(n)) names.push(n);
  } else if (names.every(n => cluster.includes(n))) names = [];
  if (names.length === before.length && names.every((n, i) => n === before[i])) return null;
  return withDnsNames(store, names);
}

/** A copy of the store with `names` as its accepted host names (none: the list goes); every other field of spec.hosting is kept. */
function withDnsNames(store: Obj, names: string[]): Obj {
  const after: Obj = JSON.parse(JSON.stringify(store));
  const hosting = { ...(after.spec.hosting ?? {}) };
  if (names.length) hosting.dnsNames = names;
  else delete hosting.dnsNames;
  if (Object.keys(hosting).length) after.spec.hosting = hosting;
  else delete after.spec.hosting;
  return after;
}

/** Whether the store runs one gateway (spec.gateway.instances 1, or unset, which the store page reads as 1): a restart then stops it before the new one is ready. */
const oneGateway = (store: Obj): boolean => Number(store.spec?.gateway?.instances ?? 1) <= 1;

const sameObject = (a: Obj, b: Obj) => a.metadata.namespace === b.metadata.namespace && a.metadata.name === b.metadata.name;

/**
 * What a change of the store's accepted host names means, one line each,
 * for its preview: the gateways restart (Rook passes the names to RGW as an
 * argument; with one gateway the store does not answer meanwhile, since
 * Rook's Deployment stops the old pod first), which hosts RGW accepts
 * afterwards, and the hosts of the
 * store's Exposures it refuses. `before` null: a store being created, which
 * has no gateway to restart yet. `ingresses`: the store's namespace, to
 * find the Exposures; null when unknown.
 */
export function dnsNamesConsequences(before: Obj | null, after: Obj, ingresses: Obj[] | null): string[] {
  const n = after.metadata.name;
  const names = dnsNamesOf(after);
  const old = before ? dnsNamesOf(before) : [];
  const cluster = inClusterNames(after).filter(c => names.includes(c) && !old.includes(c));
  const added = namesRookAdds(after).filter(x => !names.includes(x));
  const refused = storeExposures(after, ingresses ?? []).flatMap(x => refusedHosts(after, x).map(h => `${h} (Ingress ${x.ingress.metadata.name})`));
  return [
    before &&
      `Every change to hosting.dnsNames restarts the gateways of ${n}: Rook passes the names to RGW as an argument. ${
        oneGateway(after)
          ? `With one gateway, ${n} does not answer until the new gateway is ready: Rook stops the old one before it starts the new one.`
          : 'Requests in flight while a gateway restarts fail.'
      }`,
    names.length
      ? `${before ? 'Afterwards RGW' : 'RGW'} accepts only these hosts and refuses requests for any other: ${words(names)}${added.length ? ` (and ${words(added)}, which Rook adds itself)` : ''}.`
      : `Afterwards no name is listed: RGW accepts requests for any host again.`,
    cluster.length && `The Service's in-cluster names are listed too, so apps inside the cluster keep reaching ${n} by them: ${words(cluster)}.`,
    refused.length &&
      `RGW then refuses requests for ${words(refused)}: clients on ${refused.length > 1 ? 'them get errors until they are' : 'it get errors until it is'} listed too.`,
  ].filter((l): l is string => !!l);
}

/**
 * One change preview of an Exposure change: the Ingress (created, updated
 * or deleted), or an update of the store when its accepted host names
 * (hosting.dnsNames) change. `before` is the object as it is, `after` as it
 * will be; each is there exactly when the op has it.
 */
export type ExposureStep = {
  consequences: string[];
  /** Above the diff of a second preview: what the first one left that only this one fixes. */
  warning?: string;
} & (StoreStep | IngressStep);

/** The store's preview: an update of its accepted host names. */
type StoreStep = { target: 'store'; op: 'update'; before: Obj; after: Obj };

type IngressStep =
  | { target: 'ingress'; op: 'create'; before?: undefined; after: Obj }
  | { target: 'ingress'; op: 'update'; before: Obj; after: Obj }
  | { target: 'ingress'; op: 'delete'; before: Obj; after?: undefined };

/** The change previews of an Exposure change, in a row. */
export interface ExposurePlan {
  /** In order; none when nothing changes. */
  steps: ExposureStep[];
  /** What Cairn says when the first preview was applied and the second was not (cancelled, or closed after an error); null with one preview. */
  stopped: { title: string; lines: string[] } | null;
}

/** "gains a and b", "loses c", "gains a and loses c". */
function namesChange(before: Obj, after: Obj): string {
  const b = dnsNamesOf(before);
  const a = dnsNamesOf(after);
  const added = a.filter(x => !b.includes(x));
  const removed = b.filter(x => !a.includes(x));
  return [added.length && `gains ${words(added)}`, removed.length && `loses ${words(removed)}`].filter(Boolean).join(' and ');
}

/**
 * The store's preview for the host virtual-host style lists: `listedBefore`
 * before the change, `listedAfter` after it (null: none). `ingress`: the
 * Exposure's Ingress as it is and as it will be (null once removed), so the
 * hosts RGW refuses afterwards count it as it will be.
 */
function storeStep(
  store: Obj,
  listedBefore: string | null,
  listedAfter: string | null,
  ingresses: Obj[] | null,
  ingress: { before: Obj | null; after: Obj | null }
): (ExposureStep & StoreStep) | null {
  if (listedBefore === listedAfter) return null;
  const after = dnsNamesUpdate(store, { add: listedAfter ?? undefined, remove: listedBefore ?? undefined });
  if (!after) return null;
  return { target: 'store', op: 'update', before: store, after, consequences: dnsNamesConsequences(store, after, withIngress(ingresses, ingress)) };
}

/** The store's Ingresses with the Exposure's as it will be (none once removed), for the hosts RGW refuses afterwards. */
function withIngress(ingresses: Obj[] | null, ingress: { before: Obj | null; after: Obj | null }): Obj[] {
  const { before: old, after: now } = ingress;
  return [...(ingresses ?? []).filter(i => !(old && sameObject(i, old)) && !(now && sameObject(i, now))), ...(now ? [now] : [])];
}

/**
 * The store's preview for a host the Exposure is about to serve, with
 * virtual-host style off: when the store's hosting.dnsNames is set and RGW
 * would refuse the host, it joins the list after every entry, and nothing
 * else (as "Add" does: the list is set already, and Cairn widens it no
 * further). Null while RGW accepts the host: no list (any host, and an
 * unset list stays unset), listed, or a name Rook adds itself.
 */
function hostStep(
  store: Obj,
  host: string | null,
  ingresses: Obj[] | null,
  ingress: { before: Obj | null; after: Obj | null }
): (ExposureStep & StoreStep) | null {
  const names = dnsNamesOf(store);
  if (!host || rgwAccepts(store, names, host)) return null;
  const after = withDnsNames(store, [...names, host]);
  const n = store.metadata.name;
  return {
    target: 'store',
    op: 'update',
    before: store,
    after,
    consequences: [
      `The hosting.dnsNames of ${n} is set and does not list ${host}, which the Ingress ${
        (ingress.after ?? ingress.before)?.metadata.name
      } serves: RGW would refuse requests for it. ${host} joins the list, after the entries listed; nothing else changes.`,
      ...dnsNamesConsequences(store, after, withIngress(ingresses, ingress)),
    ],
  };
}

/**
 * The two previews in a row. The order follows one rule: the wildcard rule
 * exists only while RGW lists the host, so the store goes first when the
 * option turns on; otherwise (off, a host change, Remove) the Ingress goes
 * first. With the option off, a host a set list lacks (hostStep) is listed
 * first too: the step only adds, so nothing RGW accepts is taken away in
 * between. Each preview says what the other does, and `stopped` what was
 * applied and what was not when the second is not applied.
 */
function planInOrder(store: Obj, ingress: ExposureStep & IngressStep, st: (ExposureStep & StoreStep) | null, storeFirst: boolean): ExposurePlan {
  if (!st) return { steps: [ingress], stopped: null };
  const n = store.metadata.name;
  const name = (ingress.after ?? ingress.before)?.metadata.name;
  const change = `the hosting.dnsNames of ${n} ${namesChange(st.before, st.after)}`;
  const listed = dnsNamesOf(storeFirst ? st.after : st.before);
  // What the Ingress serves once the first preview is applied, and whether RGW refuses it.
  const served = storeFirst ? servedHost(ingress.before) : servedHost(ingress.after);
  const refused = !!served && !rgwAccepts(store, listed, served);
  const ingressText =
    ingress.op === 'create'
      ? `the Ingress ${name} for ${words(ruleHosts(ingress.after))}`
      : ingress.op === 'delete'
      ? `the removal of the Ingress ${name}`
      : `the change of the Ingress ${name}, which then serves ${words(ruleHosts(ingress.after))}`;
  // Store first: the host the Ingress serves once both are applied. With virtual-host style the wildcard rule needs it listed; without, the host itself does once the list is set.
  const host = servedHost(ingress.after) ?? '';
  const vhost = !!ingress.after && readVirtualHost(ingress.after);
  if (storeFirst) {
    st.consequences.push(
      `The Ingress's preview follows: ${ingressText}. ${
        vhost ? `The rule for ${wildcard(host)} exists only while RGW lists ${host}` : `RGW accepts ${host} only once the list names it`
      }, so the store goes first.`
    );
    ingress.consequences.push(
      `Since the previous preview the hosting.dnsNames of ${n} lists ${host}, so ${
        vhost ? `RGW takes the bucket from the host in http://<bucket>.${host}` : 'RGW accepts requests for it'
      }.`
    );
  } else {
    // Other names keep the list set without the Exposure's own host: RGW refuses it once both previews are applied.
    const final = dnsNamesOf(st.after);
    const lost = servedHost(ingress.after);
    ingress.consequences.push(
      `The store's preview follows: ${change}. That restarts the gateways of ${n}, and RGW refuses hosts not listed afterwards${
        !final.length
          ? ' (with none listed, it accepts any host)'
          : lost && !rgwAccepts(store, final, lost)
          ? `, ${lost} among them: the other names keep the list set, so the Exposure stops answering until ${lost} is listed again`
          : ''
      }.`
    );
    if (refused) st.warning = `The Ingress ${name} serves ${served} since the previous preview: RGW refuses ${served} until this change lists it.`;
  }
  // What Cairn meant to take out of the list and leaves in it.
  const kept = dnsNamesOf(st.before).filter(x => !dnsNamesOf(st.after).includes(x));
  const lines = [
    `Applied: ${storeFirst ? change : ingressText}.`,
    `Not applied: ${storeFirst ? ingressText : change}.`,
    // Store first only adds: a host RGW refuses there was refused before, and the Ingress's preview moves away from it.
    refused && storeFirst
      ? `RGW still refuses ${served}, which the Ingress ${name} serves: the hosting.dnsNames of ${n} does not list it.`
      : refused
      ? `RGW refuses ${served}, which the Ingress ${name} serves, until the hosting.dnsNames of ${n} lists it: clients outside the cluster get errors there. Add ${served} to it to finish: the store page warns on the Exposure ${name} and offers Add.`
      : served && `${n} keeps answering on ${served}.`,
    storeFirst
      ? `${ingress.op === 'create' ? `Expose ${n}` : `Change the Exposure ${name}`} again to finish: ${
          vhost ? 'the names are' : `${host} is`
        } listed already, so only the Ingress's preview follows.`
      : !refused && kept.length > 0 &&
        `The hosting.dnsNames of ${n} still lists ${words(kept)}, so RGW keeps refusing hosts it does not list. Remove ${
          kept.length === 1 ? 'it' : 'them'
        } from the store yourself once nothing needs ${kept.length === 1 ? 'it' : 'them'}.`,
  ].filter((l): l is string => !!l);
  const title = storeFirst
    ? `The Ingress ${name} was not ${ingress.op === 'create' ? 'created' : 'changed'}`
    : refused
    ? `RGW refuses ${served}`
    : `The hosting.dnsNames of ${n} was not changed`;
  return { steps: storeFirst ? [st, ingress] : [ingress, st], stopped: { title, lines } };
}

/**
 * The previews of Expose from the store page: the Ingress; first the
 * store's accepted host names with virtual-host style (unless they are
 * listed already, as the create-store form does for a new store), or when
 * the list is set without the host (hostStep), so RGW never refuses the new
 * Exposure. `ingresses`: the store's namespace, for the hosts RGW refuses
 * afterwards.
 */
export function exposePlan(store: Obj, choice: ExposureChoice, ingresses: Obj[] | null): ExposurePlan {
  const ingress: ExposureStep & IngressStep = { target: 'ingress', op: 'create', after: exposureIngress(store, choice), consequences: exposeConsequences(store, choice) };
  const touched = { before: null, after: ingress.after };
  const st = choice.virtualHost ? storeStep(store, null, choice.host, ingresses, touched) : hostStep(store, choice.host, ingresses, touched);
  return planInOrder(store, ingress, st, true);
}

/**
 * The previews of Change: the Ingress (exposureUpdate) and, when
 * virtual-host style turns on or off or its host changes, the store's
 * accepted host names; with the option off, a new host joins a set list
 * that lacks it, store first (hostStep). No step when the Ingress does not
 * change, nor for a host that stays: a host that a set list lacks already
 * is listed by "Add" on the store page (addHostStep).
 */
export function changePlan(store: Obj, x: Exposure, choice: ExposureChoice, ingresses: Obj[] | null): ExposurePlan {
  const after = exposureUpdate(x, choice);
  if (!updatePatch(x.ingress, after).length) return { steps: [], stopped: null };
  const listedBefore = x.virtualHost ? x.host : null;
  const listedAfter = choice.virtualHost ?? x.virtualHost ? choice.host || x.host : null;
  // The option on before and after: a host change replaces the old host in a set list; an unset list stays unset (only turning the option on sets it).
  const st =
    listedBefore && listedAfter && !dnsNamesOf(store).length ? null : storeStep(store, listedBefore, listedAfter, ingresses, { before: x.ingress, after });
  const ingress: ExposureStep & IngressStep = { target: 'ingress', op: 'update', before: x.ingress, after, consequences: changeConsequences(x, choice) };
  // The option off before and after: a new host joins a set list that lacks it, before the Ingress moves to it; the old host stays listed.
  const moved = !listedBefore && !listedAfter && !!choice.host && choice.host !== x.host;
  const listing = moved ? hostStep(store, choice.host, ingresses, { before: x.ingress, after }) : null;
  return planInOrder(store, ingress, st ?? listing, (!!listedAfter && !listedBefore) || !!listing);
}

/** The previews of Remove: the Ingress; with virtual-host style, then the store's accepted host names lose its host. */
export function removePlan(store: Obj, x: Exposure, ingresses: Obj[] | null): ExposurePlan {
  const ingress: ExposureStep & IngressStep = { target: 'ingress', op: 'delete', before: x.ingress, consequences: removeConsequences(store, x) };
  return planInOrder(store, ingress, x.virtualHost ? storeStep(store, x.host, null, ingresses, { before: x.ingress, after: null }) : null, false);
}

/**
 * The preview of "Add" on an Exposure with a host RGW refuses: the store's
 * hosting.dnsNames gains the Exposure's hosts it lacks, after every entry
 * listed, and nothing else (the list is set already: Add does not widen
 * what RGW accepts beyond them). Null unless RGW refuses a host on the
 * store as read now: listed meanwhile, or the list no longer set (adding
 * would set it, and RGW would refuse every other host). `ingresses`: the
 * store's namespace, for the hosts RGW still refuses afterwards.
 */
export function addHostStep(store: Obj, x: Exposure, ingresses: Obj[] | null): (ExposureStep & StoreStep) | null {
  const missing = refusedHosts(store, x);
  if (!missing.length) return null;
  const after = withDnsNames(store, [...dnsNamesOf(store), ...missing]);
  const one = missing.length === 1;
  return {
    target: 'store',
    op: 'update',
    before: store,
    after,
    consequences: [
      `${words(missing)}, the host${one ? '' : 's'} of the Ingress ${x.ingress.metadata.name}, join${one ? 's' : ''} the list: once the gateways restart, RGW accepts requests for ${
        one ? 'it' : 'them'
      }.`,
      ...dnsNamesConsequences(store, after, ingresses),
    ],
  };
}

/** Said on the virtual-host option: a wildcard certificate covers one label. */
export const DOTTED_BUCKETS_NOTE =
  'Bucket names with dots, such as my.bucket, do not work in virtual-host style with TLS: the certificate for *.<host> covers one label, so clients that verify it refuse <my.bucket>.<host>.';

/**
 * The note for the bucket name of a claim whose store serves buckets
 * virtual-host style with TLS (an issuer's certificate, or a Secret's):
 * a name with dots fails certificate verification there. Null otherwise.
 */
export function bucketNameNote(store: Obj | null | undefined, ingresses: Obj[]): string | null {
  if (!store || !storeExposures(store, ingresses).some(x => x.virtualHost && x.tls.mode !== 'controller')) return null;
  return `${store.metadata.name} serves buckets as host names with TLS: a name with dots fails certificate verification there, so use "-" instead.`;
}

/* ------------------------------------------- the endpoints Cairn shows */

/** A store's addresses, labelled as Cairn shows them on the store list, "Show keys" and bucket claims. */
export interface StoreEndpoints {
  /** Where the gateways answer inside the cluster, as Rook reports it; bucket claims and users get it. */
  cluster: string[];
  /** Where S3 clients outside the cluster reach it, from every Exposure of the store; null while unknown. */
  exposed: string[] | null;
}

/**
 * The Cluster endpoint and the Exposed endpoints of a store, each once.
 * Every Exposure counts, whoever made it. `ingresses` is null while they
 * cannot be read (loading, or the role may not list them): the Exposed
 * endpoints are then unknown, which is not none.
 */
export function storeEndpoints(store: Obj, ingresses: Obj[] | null): StoreEndpoints {
  const exposed = ingresses ? [...new Set(storeExposures(store, ingresses).flatMap(x => x.endpoints))] : null;
  return { cluster: storeInfo(store, []).endpoints, exposed };
}
