/*
 * Object store Exposures: what the Expose fields read from the cluster,
 * and the Ingress writes through the change preview (YAML diff,
 * server-side dry run, Apply; a change is a JSON Patch with a test for
 * each edited field). The decisions are in src/model/exposure.ts.
 * Ingresses of the Rook namespace are watched (useKube), so the store band
 * shows a new Exposure without a refresh. The create-store form chains the
 * store's preview and the Exposure's (createStoreWithExposure).
 * cert-manager's issuers and Certificates are polled, and only once
 * discovery says the cert-manager.io group is served: without cert-manager
 * nothing is read and only the controller's certificate is offered.
 */

import React from 'react';
import {
  CertList,
  changeConsequences,
  exposeConsequences,
  Exposure,
  ExposureChoice,
  ExposureContext,
  exposureIngress,
  exposureUpdate,
  K4allIngress,
  k4allIngress,
  removeConsequences,
} from '../model/exposure';
import { updatePatch } from '../model/patch';
import { Obj } from '../model/types';
import { previewChange } from '../ui/ChangeDialog';
import { confirm } from '../ui/dialogs';
import { currentCluster, kreq } from './client';
import { useK4all } from './k4all';
import { GetState, useKGet } from './k8sOps';
import { useAllIngresses, useKube } from './kube';
import { createStore } from './objectOps';
import { Attrs, useCanState } from './permissions';

/** An access review on Ingresses; without a namespace, cluster-wide. */
export const ingressAttrs = (verb: string, namespace?: string): Attrs => ({ verb, group: 'networking.k8s.io', resource: 'ingresses', namespace });

/* ------------------------------------------------------- cert-manager */

const CERT_MANAGER = '/apis/cert-manager.io';
const served = new Map<string, boolean>();

/**
 * Whether cert-manager runs the current cluster: discovery serves its API
 * group (200) or not (404). Only those answers are kept for the session;
 * any other (403, a timeout) is unknown (null), asked again next time.
 */
async function certManagerServed(): Promise<boolean | null> {
  const cluster = currentCluster();
  const known = served.get(cluster);
  if (known !== undefined) return known;
  const on = await kreq(CERT_MANAGER).then(
    () => true,
    (e: any) => (e?.status === 404 ? false : null)
  );
  if (on !== null) served.set(cluster, on);
  return on;
}

/** Whether the cert-manager.io group is served; null until discovery answers, or when it cannot tell. */
function useCertManagerServed(): boolean | null {
  const [on, setOn] = React.useState<boolean | null>(null);
  const cluster = currentCluster();
  React.useEffect(() => {
    let alive = true;
    certManagerServed().then(v => alive && setOn(v));
    return () => {
      alive = false;
    };
  }, [cluster]);
  return on;
}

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

/* -------------------------------------------------------- the context */

/**
 * What the Expose fields know about the cluster: its IngressClasses, k4all's
 * ingress address and class, every Ingress for the duplicate-host check,
 * and cert-manager's issuers for the TLS choice. The cluster-wide list runs
 * only for a user allowed to list Ingresses cluster-wide; without it there
 * is no duplicate check, and on k4all no address (the host starts empty).
 */
export function useExposureContext(store: { name: string; namespace: string }): ExposureContext {
  const kube = useKube();
  const k4all = useK4all();
  const listAll = useCanState(ingressAttrs('list')) === true;
  const all = useAllIngresses(listAll);
  const allIngresses = listAll && all.loaded && !all.error ? all.items : null;
  const classes = kube.ingressClasses.forbidden ? null : kube.ingressClasses.items;
  const k4allIng = React.useMemo(() => k4allIngress({ k4all, ingresses: allIngresses ?? [] }), [k4all, allIngresses]);
  const { clusterIssuers, issuers } = useIssuers(store.namespace);
  return React.useMemo(
    () => ({ store: { name: store.name, namespace: store.namespace }, classes, k4all: k4allIng, allIngresses, clusterIssuers, issuers }),
    [store.name, store.namespace, classes, k4allIng, allIngresses, clusterIssuers, issuers]
  );
}

/**
 * k4all's ingress address and class, for the stale-host check on the store
 * page. Lists every Ingress (Headlamp's lives in another namespace) only
 * on k4all and for a user allowed to.
 */
export function useK4allIngress(): K4allIngress {
  const k4all = useK4all();
  const listAll = useCanState(ingressAttrs('list')) === true;
  const all = useAllIngresses(k4all && listAll);
  const items = k4all && listAll && all.loaded && !all.error ? all.items : null;
  return React.useMemo(() => k4allIngress({ k4all, ingresses: items ?? [] }), [k4all, items]);
}

/** Previews and creates the store's Exposure. Resolves true when applied. */
export function exposeStore(store: Obj, choice: ExposureChoice): Promise<boolean> {
  const after = exposureIngress(store, choice);
  return previewChange({
    title: `Expose ${store.metadata.name}`,
    op: 'create',
    after,
    consequences: exposeConsequences(store, choice),
    action: 'Expose',
    target: `ingress ${after.metadata.namespace}/${after.metadata.name}`,
    note: `The ingress controller of class ${choice.className} serves it.`,
  });
}

/** The listed Ingress with its apiVersion and kind, which the API path needs (a list answer may omit them per item). */
const asIngress = (ing: Obj): Obj => ({ ...ing, apiVersion: ing.apiVersion ?? 'networking.k8s.io/v1', kind: ing.kind ?? 'Ingress' });

/**
 * Previews and patches an Exposure (Cairn's or made by hand). Resolves true
 * when applied, false when cancelled, 'unchanged' (no preview) when the
 * choice changes nothing.
 */
export async function changeExposure(store: Obj, x: Exposure, choice: ExposureChoice): Promise<boolean | 'unchanged'> {
  const before = asIngress(x.ingress);
  const after = exposureUpdate({ ...x, ingress: before }, choice);
  if (!updatePatch(before, after).length) return 'unchanged';
  return previewChange({
    title: `Change the Exposure ${before.metadata.name}`,
    op: 'update',
    before,
    after,
    consequences: changeConsequences(store, x, choice),
    action: 'Change',
    target: `ingress ${before.metadata.namespace}/${before.metadata.name}`,
    note: `The ingress controller of class ${choice.className || x.className || 'the default class'} serves it.`,
  });
}

/** Previews and deletes an Exposure's Ingress. Resolves true when applied. */
export function removeExposure(store: Obj, x: Exposure): Promise<boolean> {
  const before = asIngress(x.ingress);
  return previewChange({
    title: `Remove the Exposure ${before.metadata.name}`,
    op: 'delete',
    before,
    danger: true,
    consequences: removeConsequences(store, x),
    action: 'Remove Exposure',
    target: `ingress ${before.metadata.namespace}/${before.metadata.name}`,
  });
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
  if (!(await createStore(cr, { onDone: r => (answer.store = r as Obj) }))) return 'cancelled';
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
    } Expose it from the store page when you are ready: its band offers Expose.`,
  });
  return 'done';
}
