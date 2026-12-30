/*
 * Object store Exposures: what the Expose fields read from the cluster,
 * and the Ingress writes through the change preview (YAML diff,
 * server-side dry run, Apply; a change is a JSON Patch with a test for
 * each edited field). The decisions are in src/model/exposure.ts.
 * Ingresses of the Rook namespace are watched (useKube), so the store band
 * shows a new Exposure without a refresh. The create-store form chains the
 * store's preview and the Exposure's (createStoreWithExposure).
 * Virtual-host style also changes the store's accepted host names
 * (hosting.dnsNames), and so do Expose and a host change when the list is
 * set without the host: Expose, Change and Remove then run the model's two
 * previews in a row (exposePlan, changePlan, removePlan), on the store as
 * the API server has it now; a plan with a store step is refused there when
 * the role may not change the store. "Add" lists the hosts of an Exposure
 * that RGW refuses in the store's accepted host names, on the store read
 * again too.
 * cert-manager's issuers and Certificates are polled, and only once
 * discovery says the cert-manager.io group is served: without cert-manager
 * nothing is read and only the controller's certificate is offered.
 * On k4all, the ClusterConfig is polled for the ingress domain and class
 * the operator publishes, when the role may get it.
 */

import React from 'react';
import {
  addHostStep,
  CertList,
  changePlan,
  dnsNamesConsequences,
  dnsNamesUpdate,
  exposePlan,
  Exposure,
  ExposureChoice,
  ExposureContext,
  ExposurePlan,
  ExposureStep,
  K4allIngress,
  k4allIngress,
  removePlan,
} from '../model/exposure';
import { K4ALL_GROUP } from '../model/ownership';
import { Obj } from '../model/types';
import { ChangeOptions, previewChange } from '../ui/ChangeDialog';
import { confirm } from '../ui/dialogs';
import { pathOf } from './apply';
import { kget } from './client';
import { useApiGroupServed } from './discovery';
import { useK4all } from './k4all';
import { GetState, useKGet } from './k8sOps';
import { readItems, useAllIngresses, useKube } from './kube';
import { createStore } from './objectOps';
import { Attrs, rookAttrs, useCanState } from './permissions';

/** An access review on Ingresses; without a namespace, cluster-wide. */
export const ingressAttrs = (verb: string, namespace?: string): Attrs => ({ verb, group: 'networking.k8s.io', resource: 'ingresses', namespace });

/** An access review on changing the store's accepted host names (hosting.dnsNames): patch on CephObjectStores in its namespace. */
export const storePatchAttrs = (namespace: string): Attrs => rookAttrs('patch', 'cephobjectstores', namespace);

/** Why the role may not change the store's accepted host names, which `what` does ("virtual-host style changes them"). */
export const storePatchDenied = (namespace: string, what: string): string =>
  `Your role does not allow changing object stores in ${namespace}: ${what}, which takes cairn-editor`;

/* ------------------------------------------------------- cert-manager */

const CERT_MANAGER_GROUP = 'cert-manager.io';
const CERT_MANAGER = `/apis/${CERT_MANAGER_GROUP}`;

/**
 * Whether cert-manager runs the current cluster: discovery serves its API
 * group (200) or not (404); null until it answers, and for any other
 * answer (a 403, a timeout), which is asked again next time.
 */
const useCertManagerServed = (): boolean | null => useApiGroupServed(CERT_MANAGER_GROUP);

/** A polled cert-manager list as the model takes it. */
function certList(on: boolean | null, s: GetState): CertList {
  if (on === false || s.missing) return 'missing';
  if (!on || !s.loaded) return null;
  if (s.forbidden) return 'denied';
  return s.error ? null : ((s.data?.items ?? []) as Obj[]);
}

const certPath = (resource: string, namespace?: string) =>
  `${CERT_MANAGER}/v1${namespace ? `/namespaces/${encodeURIComponent(namespace)}` : ''}/${resource}`;

/** cert-manager's ClusterIssuers and the Issuers of a namespace, every minute; nothing is read without cert-manager. */
export function useIssuers(namespace: string): { clusterIssuers: CertList; issuers: CertList } {
  const on = useCertManagerServed();
  const ci = useKGet(on && namespace ? certPath('clusterissuers') : null, 60000);
  const ni = useKGet(on && namespace ? certPath('issuers', namespace) : null, 60000);
  return React.useMemo(() => ({ clusterIssuers: certList(on, ci), issuers: certList(on, ni) }), [on, ci, ni]);
}

/** cert-manager's Certificates of a namespace, every 15 s while `enabled`, for the certificate state of Exposures. */
export function useCertificates(namespace: string, enabled: boolean): CertList {
  const on = useCertManagerServed();
  const s = useKGet(on && enabled ? certPath('certificates', namespace) : null, 15000);
  return React.useMemo(() => certList(on, s), [on, s]);
}

/* ------------------------------------------------ k4all's ClusterConfig */

const K4ALL_CLUSTER_CONFIG = 'k4all-cluster-config';
const CLUSTER_CONFIG_PATH = `/apis/${K4ALL_GROUP}/v1alpha1/clusterconfigs/${K4ALL_CLUSTER_CONFIG}`;

/**
 * k4all's ClusterConfig, every minute, for the ingress domain and class its
 * status publishes (k4all-operator#129). Read only on k4all and once an
 * access review allows the get. Null while unknown and when it cannot be
 * read (no right, no such CRD or version, any error): the model then falls
 * back as with an operator that does not publish them. `answered`: the
 * read, or the access review's "no", is in, so null is no longer "not yet".
 */
function useK4allClusterConfig(k4all: boolean): { clusterConfig: Obj | null; answered: boolean } {
  const allowed = useCanState(k4all ? { verb: 'get', group: K4ALL_GROUP, resource: 'clusterconfigs', name: K4ALL_CLUSTER_CONFIG } : null);
  const read = useKGet<Obj>(allowed ? CLUSTER_CONFIG_PATH : null, 60000);
  return { clusterConfig: read.data ?? null, answered: allowed === false || read.loaded };
}

/* -------------------------------------------------------- the context */

/**
 * Every Ingress of the cluster, and k4all's ingress domain and class: the
 * one source of both. The domain and class come from the ClusterConfig's
 * status, else from Headlamp's Ingress (another namespace) and `traefik`.
 * Every Ingress is listed only for a user allowed to list them
 * cluster-wide (else `all` is null, as until read): with `always`, on any
 * cluster (the duplicate-host check); without, only on k4all once the
 * ClusterConfig has answered and while its status gives no domain (the
 * stale host).
 */
function useClusterIngresses(always: boolean): { all: Obj[] | null; k4all: K4allIngress } {
  const k4all = useK4all();
  const { clusterConfig, answered } = useK4allClusterConfig(k4all);
  const published = React.useMemo(() => k4allIngress({ k4all, clusterConfig, ingresses: [] }).domain !== null, [k4all, clusterConfig]);
  const on = useCanState(ingressAttrs('list')) === true && (always || (k4all && answered && !published));
  const list = useAllIngresses(on);
  const all = on ? readItems(list) : null;
  const ingress = React.useMemo(() => k4allIngress({ k4all, clusterConfig, ingresses: all ?? [] }), [k4all, clusterConfig, all]);
  return React.useMemo(() => ({ all, k4all: ingress }), [all, ingress]);
}

/**
 * What the Expose fields know about the cluster: its IngressClasses, k4all's
 * ingress domain and class, every Ingress for the duplicate-host check,
 * and cert-manager's issuers for the TLS choice. The cluster-wide list runs
 * only for a user allowed to list Ingresses cluster-wide; without it there
 * is no duplicate check, and on k4all no domain unless the ClusterConfig's
 * status gives it (the host starts empty otherwise). That list is polled:
 * the Rook namespace's part comes from the watched list, so an Exposure
 * just removed there no longer takes its host.
 */
export function useExposureContext(store: { name: string; namespace: string }): ExposureContext {
  const kube = useKube();
  const { all, k4all } = useClusterIngresses(true);
  const { ns, ingresses } = kube;
  const allIngresses = React.useMemo(() => {
    const watched = readItems(ingresses);
    return all && watched ? [...all.filter(i => i.metadata.namespace !== ns), ...watched] : all;
  }, [all, ns, ingresses]);
  const ic = kube.ingressClasses;
  const classes = ic.forbidden ? null : !ic.loaded ? 'loading' : ic.error ? 'failed' : ic.items;
  const { clusterIssuers, issuers } = useIssuers(store.namespace);
  return React.useMemo(
    () => ({ store: { name: store.name, namespace: store.namespace }, classes, k4all, allIngresses, clusterIssuers, issuers }),
    [store.name, store.namespace, classes, k4all, allIngresses, clusterIssuers, issuers]
  );
}

/** k4all's ingress domain and class, for the stale-host check on the store page: off k4all nothing is read. */
export const useK4allIngress = (): K4allIngress => useClusterIngresses(false).k4all;

/** The listed Ingress with its apiVersion and kind, which the API path needs (a list answer may omit them per item). */
const asIngress = (ing: Obj): Obj => ({ ...ing, apiVersion: ing.apiVersion ?? 'networking.k8s.io/v1', kind: ing.kind ?? 'Ingress' });

const asStore = (s: Obj): Obj => ({ ...s, apiVersion: s.apiVersion ?? 'ceph.rook.io/v1', kind: s.kind ?? 'CephObjectStore' });

/**
 * The store as the API server has it now, when virtual-host style may
 * change its accepted host names: the store list is polled, so the store on
 * the page can predate the last change. The page's copy when the read fails.
 */
async function storeNow(store: Obj, needed: boolean): Promise<Obj> {
  const s = asStore(store);
  if (!needed) return s;
  return kget<Obj>(pathOf(s)).then(asStore, () => s);
}

/**
 * The preview of a step on the store: its accepted host names. `onDone`
 * runs once it is applied: the store list is polled, so the page reads it
 * again rather than show the old names (and warn on a host they now list).
 */
function storePreview(step: Extract<ExposureStep, { target: 'store' }>, onDone?: () => void): ChangeOptions {
  const st = step.before;
  return {
    title: `Change the accepted host names of ${st.metadata.name}`,
    op: 'update',
    before: st,
    after: step.after,
    consequences: step.consequences,
    warning: step.warning,
    action: 'Change host names',
    target: `objectstore ${st.metadata.namespace}/${st.metadata.name}`,
    note: 'Rook applies it and restarts the gateways with the new names.',
    onDone: () => onDone?.(),
  };
}

/** What the store page passes to the writes that may change the store's accepted host names. */
export interface StoreChanged {
  /** Runs after a store preview is applied (Add, or virtual-host style): the page reads the store list again. */
  onStoreChanged?: () => void;
  /** Why the role may not change the store (an access review), or null: a plan with a store step is then refused with it, before any preview. */
  storeDenied?: string | null;
}

/**
 * Runs the plan's previews in a row. False when the first is not applied
 * (nothing changed: the form stays open), or when the plan changes the
 * store and the role may not (an information dialog says why); true once
 * the first is applied, and when the second is not, an information dialog
 * says what was applied and what was not. 'unchanged' when the plan has no
 * step. The plan is built on the store as read again, so the gate follows
 * it, not the page's copy.
 */
async function runPlan(
  store: Obj,
  plan: ExposurePlan,
  ingressPreview: (step: ExposureStep) => ChangeOptions,
  o: StoreChanged = {}
): Promise<boolean | 'unchanged'> {
  if (o.storeDenied && plan.steps.some(s => s.target === 'store')) {
    await confirm({ infoOnly: true, title: `Cairn cannot change the accepted host names of ${store.metadata.name}`, body: `${o.storeDenied}.` });
    return false;
  }
  const [first, second] = plan.steps.map(s => (s.target === 'store' ? storePreview(s, o.onStoreChanged) : ingressPreview(s)));
  if (!first) return 'unchanged';
  if (!(await previewChange(first))) return false;
  if (second && !(await previewChange(second)) && plan.stopped)
    await confirm({ infoOnly: true, title: plan.stopped.title, consequences: plan.stopped.lines });
  return true;
}

/**
 * Previews and creates the store's Exposure; with virtual-host style, or
 * when the store's accepted host names are set without the host, those
 * names first. The store is read again for them. Resolves true once
 * anything was applied. `ingresses`: the store's namespace, for the hosts
 * RGW refuses.
 */
export async function exposeStore(store: Obj, choice: ExposureChoice, ingresses: Obj[] | null = null, o: StoreChanged = {}): Promise<boolean> {
  const s = await storeNow(store, true);
  const done = await runPlan(s, exposePlan(s, choice, ingresses), step => ({
    title: `Expose ${s.metadata.name}`,
    op: 'create',
    after: step.after,
    consequences: step.consequences,
    action: 'Expose',
    target: `ingress ${step.after?.metadata.namespace}/${step.after?.metadata.name}`,
    note: `The ingress controller of class ${choice.className} serves it.`,
  }), o);
  return done === true;
}

/**
 * Previews and patches an Exposure (Cairn's or made by hand), and the
 * store's accepted host names when virtual-host style turns on or off, or
 * the host changes (with the option off, only when a set list lacks the new
 * host), in the model's order. Resolves true once anything was
 * applied, false when the first preview is cancelled, 'unchanged' (no
 * preview) when the choice changes nothing.
 */
export async function changeExposure(
  store: Obj,
  x: Exposure,
  choice: ExposureChoice,
  ingresses: Obj[] | null = null,
  o: StoreChanged = {}
): Promise<boolean | 'unchanged'> {
  const s = await storeNow(store, x.virtualHost || !!choice.virtualHost || (!!choice.host && choice.host !== x.host));
  const before = asIngress(x.ingress);
  const className = choice.className || x.className;
  return runPlan(s, changePlan(s, { ...x, ingress: before }, choice, ingresses), step => ({
    title: `Change the Exposure ${before.metadata.name}`,
    op: 'update',
    before,
    after: step.after,
    consequences: step.consequences,
    action: 'Change',
    target: `ingress ${before.metadata.namespace}/${before.metadata.name}`,
    note: className ? `The ingress controller of class ${className} serves it.` : 'The ingress controller of the default class serves it.',
  }), o);
}

/** Previews and deletes an Exposure's Ingress; with virtual-host style, then the store's accepted host names lose its host. Resolves true once anything was applied. */
export async function removeExposure(store: Obj, x: Exposure, ingresses: Obj[] | null = null, o: StoreChanged = {}): Promise<boolean> {
  const s = await storeNow(store, x.virtualHost);
  const before = asIngress(x.ingress);
  const done = await runPlan(s, removePlan(s, { ...x, ingress: before }, ingresses), step => ({
    title: `Remove the Exposure ${before.metadata.name}`,
    op: 'delete',
    before,
    danger: true,
    typeToConfirm: before.metadata.name,
    consequences: step.consequences,
    action: 'Remove Exposure',
    target: `ingress ${before.metadata.namespace}/${before.metadata.name}`,
  }), o);
  return done === true;
}

/**
 * "Add" on an Exposure with hosts RGW refuses: previews adding those hosts,
 * and nothing else, to the store's accepted host names (hosting.dnsNames),
 * on the store as the API server has it now. When RGW accepts them there
 * already (listed meanwhile, or the list no longer set), says so instead,
 * and the page reads the store again then too. Resolves true once applied.
 * `ingresses`: the store's namespace, for the hosts RGW still refuses.
 */
export async function addAcceptedHost(store: Obj, x: Exposure, ingresses: Obj[] | null, o: StoreChanged = {}): Promise<boolean> {
  const s = await storeNow(store, true);
  const n = s.metadata.name;
  const ing = x.ingress.metadata.name;
  const step = addHostStep(s, x, ingresses);
  if (!step) {
    await confirm({
      infoOnly: true,
      title: 'Nothing to add',
      body: `Since the page read ${n}, its hosting.dnsNames lists every host of the Ingress ${ing}, or is no longer set: RGW accepts them.`,
    });
    o.onStoreChanged?.();
    return false;
  }
  return previewChange({ ...storePreview(step, o.onStoreChanged), title: `Add to the accepted host names of ${n}`, action: 'Add' });
}

/**
 * The create-store form's change previews in a row: the store first, then,
 * when the form exposes it, its Exposure, whose owner reference needs the
 * uid the API server gives the store. 'cancelled' when the store's preview
 * is closed without applying: the form stays open with its values. Once the
 * store exists the flow is done whatever the Exposure step does
 * (`onStoreCreated` closes the form then), and a store left without its
 * Exposure is said so.
 */
export async function createStoreWithExposure(
  cr: Obj,
  choice: ExposureChoice | null,
  o: { onStoreCreated?: () => void } = {}
): Promise<'done' | 'cancelled'> {
  const answer: { store: Obj | null } = { store: null };
  // Virtual-host style: the names go into the new store's spec, so its gateways start with them.
  const named = choice?.virtualHost ? dnsNamesUpdate(cr, { add: choice.host }) : null;
  const store = named ?? cr;
  if (!(await createStore(store, { onDone: r => (answer.store = r as Obj), consequences: named ? dnsNamesConsequences(null, named, null) : [] }))) return 'cancelled';
  o.onStoreCreated?.();
  if (!choice) return 'done';
  const created = answer.store;
  const n = cr.metadata.name;
  if (created?.metadata?.uid && (await exposeStore(created, choice))) return 'done';
  await confirm({
    infoOnly: true,
    title: `${n} was created without an Exposure`,
    body: `Rook is creating ${n}; it will answer only inside the cluster, on its Cluster endpoint. ${
      created?.metadata?.uid
        ? "The Exposure's change preview was closed before it was applied."
        : "The API server's answer carried no uid for the Exposure's owner reference."
    } Expose it from the store page when you are ready: its band offers Expose.${
      named
        ? ` Its hosting.dnsNames lists ${choice?.host} and the Service's in-cluster names already, so RGW refuses other hosts; Expose with virtual-host style then needs only the Ingress's preview.`
        : ''
    }`,
  });
  return 'done';
}
