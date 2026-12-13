/*
 * The Exposure of an object store: a host name served by the cluster's
 * ingress controller and routed to the store's gateways, through an
 * Ingress `s3-<store>` in the store's namespace that the CephObjectStore
 * owns. Pure: plain objects in, plain objects out, no API calls.
 *
 * It answers which address and class are k4all's, the Exposures of a
 * store, the default host, the Expose form's state (prefill, problems,
 * warnings), the Ingress to create and what the change means. The store's
 * advertised endpoint is never touched (ADR-0001).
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

/** How the Exposure came about. Cairn's: the Ingress the store owns. */
export type ExposureKind = 'cairn';

export interface Exposure {
  ingress: Obj;
  kind: ExposureKind;
  /** The host it serves the store on. */
  host: string;
  className: string;
  /** The Exposed endpoints: http:// and https:// on each host. */
  endpoints: string[];
}

/** The store owns the Ingress: Cairn made it. The uid tells a store from an earlier one of the same name. */
function ownedBy(ing: Obj, store: Obj): boolean {
  const uid = store.metadata.uid;
  return (ing.metadata.ownerReferences ?? []).some(
    r => r.kind === 'CephObjectStore' && r.name === store.metadata.name && (!uid || !r.uid || r.uid === uid) && (r.apiVersion ?? 'ceph.rook.io/').startsWith('ceph.rook.io/')
  );
}

/** The store's Exposures among the Ingresses (of any namespace: only the store's own count). */
export function storeExposures(store: Obj, ingresses: Obj[]): Exposure[] {
  return ingresses
    .filter(i => i.metadata.namespace === store.metadata.namespace && ownedBy(i, store))
    .map(ingress => {
      const hosts = ((ingress.spec?.rules ?? []) as any[]).map(r => String(r?.host ?? '')).filter(h => h && !h.includes('*'));
      return {
        ingress,
        kind: 'cairn' as const,
        host: hosts[0] ?? '',
        className: String(ingress.spec?.ingressClassName ?? ''),
        endpoints: hosts.flatMap(h => [`http://${h}`, `https://${h}`]),
      };
    });
}

/**
 * Why the store cannot get Cairn's Exposure, or null. Cairn makes at most
 * one per store. The Exposure routes to the Service port named `http`,
 * which Rook adds only when the store has a gateway port (not just
 * securePort).
 */
export function exposeBlocker(store: Obj, ingresses: Obj[]): string | null {
  const n = store.metadata.name;
  if (storeExposures(store, ingresses).length) return `${n} already has Cairn's Exposure ${exposureName(n)}`;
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

/** Which Ingress uses each host, in its rules or TLS section ("namespace/name"). */
function usedHosts(ingresses: Obj[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const i of ingresses) {
    const who = `${i.metadata.namespace}/${i.metadata.name}`;
    for (const r of i.spec?.rules ?? []) if (r?.host) out.set(String(r.host).toLowerCase(), who);
    for (const t of i.spec?.tls ?? []) for (const h of t?.hosts ?? []) out.set(String(h).toLowerCase(), who);
  }
  return out;
}

/** Plainly, as the Expose form says it on k4all. */
const K4ALL_CERT_NOTE =
  "https:// answers with the ingress controller's certificate. On k4all it is self-signed unless one was configured: S3 clients must skip certificate verification, or use http://.";

/* ------------------------------------------------------ the Expose form */

const A_DEFAULT_CLASS = 'ingressclass.kubernetes.io/is-default-class';

/** What the user set in the Expose fields; null means untouched, so the value follows the cluster. */
export interface ExposureForm {
  className: string | null;
  host: string | null;
}

export const NEW_EXPOSURE: ExposureForm = { className: null, host: null };

/** What the Expose fields know about the cluster. */
export interface ExposureContext {
  /** The store, by name: in the create-store form it does not exist yet. */
  store: { name: string; namespace: string };
  /** The cluster's IngressClasses; null when the user may not list them. */
  classes: Obj[] | null;
  k4all: K4allIngress;
  /** Every Ingress of the cluster; null when the user may not list them cluster-wide (no duplicate check). */
  allIngresses: Obj[] | null;
}

/** The Exposure the form describes, with defaults filled in. */
export interface ExposureChoice {
  className: string;
  host: string;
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
  /** What blocks the form, by field. */
  problems: { className?: string; host?: string };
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

/** The form's state: the choice with its defaults, and what is wrong with it. */
export function exposureView(f: ExposureForm, ctx: ExposureContext): ExposureView {
  const classes = classOptions(ctx.classes ?? []);
  const className = f.className ?? classes.find(c => c.isDefault)?.name ?? (classes.length === 1 ? classes[0].name : '');
  const problems: ExposureView['problems'] = {};
  if (!className)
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
  const warnings: string[] = [];
  const taken = host && ctx.allIngresses ? usedHosts(ctx.allIngresses).get(host) : undefined;
  if (taken) warnings.push(`The Ingress ${taken} already uses ${host}: the ingress controller then picks which one answers.`);
  const notes = ctx.k4all.className ? [K4ALL_CERT_NOTE] : [];
  return { choice: { className, host }, classes, placeholder, problems, warnings, notes };
}

/* ------------------------------------------------------- the Ingress */

/**
 * Cairn's Exposure of the store: one rule for the host, path `/` Prefix,
 * to the store's Service on the port named `http` (so a port change on the
 * store keeps working). Owned by the store, so the garbage collector
 * removes it with the store. No `tls` section: https:// gets the
 * controller's own certificate (on ingress-nginx a `tls` entry would also
 * redirect http://, which breaks a PUT). Never a redirect.
 */
export function exposureIngress(store: Obj, choice: ExposureChoice): Obj {
  const name = store.metadata.name;
  return {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'Ingress',
    metadata: {
      name: exposureName(name),
      namespace: store.metadata.namespace,
      ownerReferences: [{ apiVersion: 'ceph.rook.io/v1', kind: 'CephObjectStore', name, uid: store.metadata.uid }],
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

/** What creating the Exposure means, one line each, for the change preview. */
export function exposeConsequences(store: Obj, choice: ExposureChoice): string[] {
  const n = store.metadata.name;
  const h = choice.host;
  const cluster = storeInfo(store, []).endpoints[0];
  const nip = /^(?:.+\.)?(\d{1,3}(?:\.\d{1,3}){3})\.nip\.io$/.exec(h);
  const ip = nip ? ipv4(nip[1]) : null;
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
