/*
 * The Exposure of an object store: a host name served by the cluster's
 * ingress controller and routed to the store's gateways, through an
 * Ingress `s3-<store>` in the store's namespace that the CephObjectStore
 * owns. Pure: plain objects in, plain objects out, no API calls.
 *
 * It answers which address and class are k4all's, the Exposures of a
 * store (Cairn's, made by hand, shared), the default host, the Expose and
 * Change form's state (prefill, problems, warnings, extra annotations), the
 * Ingress to create, the Ingress after a change (patched field by field),
 * a stale nip.io host, and what creating, changing, removing an Exposure
 * or deleting the store means. The store's advertised endpoint is never
 * touched (ADR-0001).
 */

import { rgwServiceName, storeInfo } from './object';
import { Obj } from './types';

/* --------------------------------------------- k4all's ingress address */

/** On Headlamp's Ingress, the host the k4all operator gave the dashboard: `dashboard.<IP>.nip.io`. */
const K4ALL_DASHBOARD_HOST = 'k4all.magesgate.com/dashboard-host';
/** k4all's IngressClass until the operator publishes it (k4all-operator#129). */
const K4ALL_CLASS = 'traefik';

export interface K4allIngress {
  /** The IPv4 address k4all's ingress controller answers on; null when unknown or not on k4all. */
  address: string | null;
  /** k4all's IngressClass; null when not on k4all. */
  className: string | null;
}

/** An IPv4 address in dotted form, or null. */
function ipv4(s: string): string | null {
  const parts = s.split('.');
  if (parts.length !== 4 || !parts.every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255)) return null;
  return parts.map(Number).join('.');
}

/**
 * Which address and class are k4all's. Everything that needs them reads
 * them here, so the source can move to the operator's ClusterConfig status
 * (k4all-operator#129) in one place. Today: the address inside the
 * dashboard host on Headlamp's Ingress, and the class `traefik`.
 */
export function k4allIngress(o: { k4all: boolean; ingresses: Obj[] }): K4allIngress {
  if (!o.k4all) return { address: null, className: null };
  let address: string | null = null;
  for (const i of o.ingresses) {
    const m = /^dashboard\.(.+)\.nip\.io$/.exec(i.metadata.annotations?.[K4ALL_DASHBOARD_HOST] ?? '');
    address = m ? ipv4(m[1]) : null;
    if (address) break;
  }
  return { address, className: K4ALL_CLASS };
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
    out.push({
      ingress,
      kind,
      host: hosts.find(r => r.host)?.host ?? '',
      className: String(ingress.spec?.ingressClassName ?? ''),
      endpoints: [...endpoints],
    });
  }
  return out.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.ingress.metadata.name.localeCompare(b.ingress.metadata.name));
}

/**
 * Why the store cannot get Cairn's Exposure, or null. Cairn makes at most
 * one per store. The Exposure routes to the Service port named `http`,
 * which Rook adds only when the store has a gateway port (not just
 * securePort).
 */
export function exposeBlocker(store: Obj, ingresses: Obj[]): string | null {
  const n = store.metadata.name;
  const ns = store.metadata.namespace;
  const owned = ingresses.find(i => i.metadata.namespace === ns && ownedBy(i, store));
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
 * of that name left to the garbage collector.
 */
export function exposeOnCreateBlocker(cr: Obj, ingresses: Obj[]): string | null {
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

/* ------------------------------------------------------- the host */

/**
 * The host Cairn proposes: `s3-<store>.<IP>.nip.io` on k4all while k4all's
 * class is selected (nip.io resolves it to the address by itself), else
 * none: Cairn never guesses an address that may not answer.
 */
export function defaultHost(storeName: string, k4all: K4allIngress, className: string): string {
  return storeName && k4all.address && className === k4all.className ? `${exposureName(storeName)}.${k4all.address}.nip.io` : '';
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

/**
 * A host Cairn proposed on k4all, `s3-<store>.<IP>.nip.io`, whose address
 * is no longer k4all's ingress address: nip.io still resolves it, to an
 * address the ingress controller has left. Returns the warning and the
 * host with the current address, for "Update host"; null otherwise. Cairn
 * never changes the host on its own: clients are configured with it.
 */
export function staleHost(x: Exposure, storeName: string, k4all: K4allIngress): { host: string; text: string } | null {
  const prefix = `${exposureName(storeName)}.`;
  if (!k4all.address || !x.host.startsWith(prefix)) return null;
  const m = /^(.+)\.nip\.io$/.exec(x.host.slice(prefix.length));
  const old = m ? ipv4(m[1]) : null;
  if (!old || old === k4all.address) return null;
  return {
    host: `${prefix}${k4all.address}.nip.io`,
    text: `${x.host} resolves to ${old}, but k4all's ingress controller now answers on ${k4all.address}: clients outside the cluster no longer reach the store there. Cairn does not change it on its own, because clients are configured with this host.`,
  };
}

/** Plainly, as the Expose form says it on k4all. */
const K4ALL_CERT_NOTE =
  "https:// answers with the ingress controller's certificate. On k4all it is self-signed unless one was configured: S3 clients must skip certificate verification, or use http://.";

/* ------------------------------------------------------ the Expose form */

const A_DEFAULT_CLASS = 'ingressclass.kubernetes.io/is-default-class';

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
}

export const NEW_EXPOSURE: ExposureForm = { className: null, host: null, annotations: [] };

/** What the Expose fields know about the cluster. */
export interface ExposureContext {
  /** The store, by name: in the create-store form it does not exist yet. */
  store: { name: string; namespace: string };
  /** The cluster's IngressClasses; null when the user may not list them. */
  classes: Obj[] | null;
  k4all: K4allIngress;
  /** Every Ingress of the cluster; null when the user may not list them cluster-wide (no duplicate check). */
  allIngresses: Obj[] | null;
  /** Change: the Ingress being changed, whose own hosts are no clash. */
  changing?: Obj | null;
}

/** The Exposure the form describes, with defaults filled in. */
export interface ExposureChoice {
  className: string;
  host: string;
  /** The extra annotations, by key (blank rows dropped). */
  annotations?: Record<string, string>;
}

export interface ClassOption {
  name: string;
  controller: string | null;
  isDefault: boolean;
}

export interface ExposureView {
  choice: ExposureChoice;
  /** The classes to choose from, the default first. */
  classes: ClassOption[];
  /** An example for an empty host. */
  placeholder: string;
  /** What blocks the form, by field; annotations by row index. */
  problems: { className?: string; host?: string; annotations?: Record<number, string> };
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

/** The form's state: the choice with its defaults, and what is wrong with it. */
export function exposureView(f: ExposureForm, ctx: ExposureContext): ExposureView {
  const classes = classOptions(ctx.classes ?? []);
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
  const notes = ctx.k4all.className && !ctx.changing?.spec?.tls?.length ? [K4ALL_CERT_NOTE] : [];
  return { choice: { className, host, annotations: listed.annotations }, classes, placeholder, problems, warnings, notes };
}

/* ------------------------------------------------------- the Ingress */

/**
 * Cairn's Exposure of the store: one rule for the host, path `/` Prefix,
 * to the store's Service on the port named `http` (so a port change on the
 * store keeps working). Owned by the store, so the garbage collector
 * removes it with the store. No `tls` section: https:// gets the
 * controller's own certificate (on ingress-nginx a `tls` entry would also
 * redirect http://, which breaks a PUT). Never a redirect. The user's extra
 * annotations go on top.
 */
export function exposureIngress(store: Obj, choice: ExposureChoice): Obj {
  const name = store.metadata.name;
  // Cairn sets no annotation of its own yet; the user's are merged over Cairn's, so theirs win on the same key.
  const annotations: Record<string, string> = { ...(choice.annotations ?? {}) };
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
      rules: [
        {
          host: choice.host,
          http: { paths: [{ path: '/', pathType: 'Prefix', backend: { service: { name: rgwServiceName(name), port: { name: 'http' } } } }] },
        },
      ],
    },
  };
}

/* ---------------------------------------------------- changing it */

/** Annotations the fields never show: kubectl's copy of the object. */
const HIDDEN_ANNOTATIONS = new Set(['kubectl.kubernetes.io/last-applied-configuration']);

/** The annotations the Change form lists: every one on the Ingress, so the user sees and edits them all. */
function listedAnnotations(ing: Obj): Record<string, string> {
  return Object.fromEntries(Object.entries(ing.metadata.annotations ?? {}).filter(([k]) => !HIDDEN_ANNOTATIONS.has(k)));
}

/**
 * The Change form of an Exposure: its host and annotations, the class
 * untouched (exposureView keeps the Ingress's own, with ExposureContext
 * .changing); `host` replaces the host ("Update host").
 */
export function changeForm(x: Exposure, host?: string): ExposureForm {
  return {
    className: null,
    host: host ?? x.host,
    annotations: Object.entries(listedAnnotations(x.ingress)).map(([key, value]) => ({ key, value })),
  };
}

/**
 * The Ingress after Change: a copy of the live one with only what the user
 * edited changed. The class; the host, in each rule that serves it, in its
 * wildcard rule and in the TLS section, so paths, ports and certificates
 * follow; the annotations the form listed (a removed row is removed). Every
 * other field and annotation is left as it is, so the JSON Patch (with a
 * `test` for each edited field) touches nothing added by hand.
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
      else if (from && h === `*.${from}`) r.host = `*.${to}`;
    }
    if (from)
      for (const t of spec.tls ?? [])
        if (Array.isArray(t?.hosts)) t.hosts = t.hosts.map((h: string) => (h === from ? to : h === `*.${from}` ? `*.${to}` : h));
  }
  if (choice.annotations) {
    const annotations: Record<string, string> = { ...(after.metadata.annotations ?? {}) };
    for (const k of Object.keys(listedAnnotations(x.ingress))) if (!(k in choice.annotations)) delete annotations[k];
    Object.assign(annotations, choice.annotations);
    if (Object.keys(annotations).length) after.metadata.annotations = annotations;
    else delete after.metadata.annotations;
  }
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

/** What Change means, one line each, for the change preview. */
export function changeConsequences(store: Obj, x: Exposure, choice: ExposureChoice): string[] {
  const from = x.host;
  const to = choice.host;
  const moved = !!to && to !== from;
  const ip = moved ? nipAddress(to) : null;
  const secrets = moved ? tlsSecrets(x.ingress, from) : [];
  return [
    moved &&
      `The ingress controller answers on http://${to} and https://${to}${from ? `, no longer on ${from}: clients configured with ${from} must move to the new host` : ''}.`,
    ip && `nip.io resolves ${to} to ${ip} for any client that can reach public DNS.`,
    choice.className && choice.className !== x.className && `The ingress controller of class ${choice.className} serves it instead of ${x.className || 'the default class'}.`,
    secrets.length &&
      `The TLS section names ${to} instead of ${from}: the certificate in the Secret ${words(secrets)} must cover it (cert-manager issues a new one when it manages the Secret).`,
    x.kind === 'handMade' &&
      `${x.ingress.metadata.name} was made by hand: Cairn changes only its class, host and listed annotations, and leaves every other field as it is.`,
  ].filter((l): l is string => !!l);
}

/** What Remove means, one line each, for the change preview. */
export function removeConsequences(store: Obj, x: Exposure): string[] {
  const n = store.metadata.name;
  const cluster = storeInfo(store, []).endpoints[0];
  const secrets = ((x.ingress.spec?.tls ?? []) as any[]).map(t => t?.secretName).filter(Boolean);
  return [
    x.endpoints.length && `The ingress controller stops serving ${words(x.endpoints)}: clients outside the cluster that use them lose the store.`,
    `${n}, its buckets and its keys stay: bucket claims and object store users keep the Cluster endpoint${cluster ? ` ${cluster}` : ''}.`,
    x.kind === 'cairn' && `Expose can give ${n} an Exposure again later.`,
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
  return [
    `The ingress controller of class ${choice.className} answers on http://${h} and https://${h} and passes every request to the Service ${rgwServiceName(n)}, port http. Buckets are reached path-style: http://${h}/<bucket>.`,
    ip && `nip.io resolves ${h} to ${ip} for any client that can reach public DNS.`,
    "No TLS section: https:// answers with the ingress controller's own certificate, and http:// keeps answering (no redirect, which would break uploads).",
    `${n} owns the Ingress: deleting ${n} deletes it.`,
    `Bucket claims and object store users keep the Cluster endpoint${cluster ? ` ${cluster}` : ''}: give the Exposed endpoint to clients outside the cluster yourself.`,
  ].filter((l): l is string => !!l);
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
