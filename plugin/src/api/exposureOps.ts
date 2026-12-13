/*
 * Object store Exposures: what the Expose fields read from the cluster,
 * and the Ingress writes through the change preview (YAML diff,
 * server-side dry run, Apply). The decisions are in src/model/exposure.ts.
 * Ingresses of the Rook namespace are watched (useKube), so the store band
 * shows a new Exposure without a refresh. The create-store form chains the
 * store's preview and the Exposure's (createStoreWithExposure).
 */

import React from 'react';
import { exposeConsequences, ExposureChoice, ExposureContext, exposureIngress, k4allIngress } from '../model/exposure';
import { Obj } from '../model/types';
import { previewChange } from '../ui/ChangeDialog';
import { confirm } from '../ui/dialogs';
import { useK4all } from './k4all';
import { useAllIngresses, useKube } from './kube';
import { createStore } from './objectOps';
import { Attrs, useCanState } from './permissions';

/** An access review on Ingresses; without a namespace, cluster-wide. */
export const ingressAttrs = (verb: string, namespace?: string): Attrs => ({ verb, group: 'networking.k8s.io', resource: 'ingresses', namespace });

/**
 * What the Expose fields know about the cluster: its IngressClasses, k4all's
 * ingress address and class, and every Ingress for the duplicate-host
 * check. The cluster-wide list runs only for a user allowed to list
 * Ingresses cluster-wide; without it there is no duplicate check, and on
 * k4all no address (the host starts empty).
 */
export function useExposureContext(store: { name: string; namespace: string }): ExposureContext {
  const kube = useKube();
  const k4all = useK4all();
  const listAll = useCanState(ingressAttrs('list')) === true;
  const all = useAllIngresses(listAll);
  const allIngresses = listAll && all.loaded && !all.error ? all.items : null;
  const classes = kube.ingressClasses.forbidden ? null : kube.ingressClasses.items;
  const k4allIng = React.useMemo(() => k4allIngress({ k4all, ingresses: allIngresses ?? [] }), [k4all, allIngresses]);
  return React.useMemo(
    () => ({ store: { name: store.name, namespace: store.namespace }, classes, k4all: k4allIng, allIngresses }),
    [store.name, store.namespace, classes, k4allIng, allIngresses]
  );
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
