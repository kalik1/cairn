/*
 * Object store Exposures: what the Expose fields read from the cluster,
 * and the Ingress writes through the change preview (YAML diff,
 * server-side dry run, Apply). The decisions are in src/model/exposure.ts.
 * Ingresses of the Rook namespace are watched (useKube), so the store band
 * shows a new Exposure without a refresh.
 */

import React from 'react';
import { exposeConsequences, ExposureChoice, ExposureContext, exposureIngress, k4allIngress } from '../model/exposure';
import { Obj } from '../model/types';
import { previewChange } from '../ui/ChangeDialog';
import { useK4all } from './k4all';
import { useAllIngresses, useKube } from './kube';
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
