import { renderHook } from '@testing-library/react';
import { CAIRN_INGRESS, CLUSTER_CONFIG, HEADLAMP_INGRESS, OLD_CLUSTER_CONFIG } from '../model/exposure.fixtures';
import { Obj } from '../model/types';
import { useExposureContext, useK4allIngress } from './exposureOps';
import { GetState } from './k8sOps';

const list = (items: Obj[]) => ({ items, error: null, loaded: true, missing: false, forbidden: false });
const NOT_YET: GetState = { data: null, error: null, loaded: false, missing: false, forbidden: false };

/* mayRead: the access review on the ClusterConfig (null: not answered); config: its read; listed: whether the last render listed every Ingress. */
const state = { mayRead: true as boolean | null, config: NOT_YET, polled: [] as Obj[], watched: [] as Obj[], listed: false };

vi.mock('./k4all', () => ({ useK4all: () => true }));
vi.mock('./discovery', () => ({ useApiGroupServed: () => false }));
vi.mock('./permissions', async orig => ({
  ...((await orig()) as object),
  useCanState: (a: { resource: string } | null) => (a?.resource === 'clusterconfigs' ? state.mayRead : true),
}));
vi.mock('./k8sOps', () => ({ useKGet: (path: string | null) => (path ? state.config : NOT_YET) }));
vi.mock('./resources', () => ({}));
vi.mock('./kube', async orig => ({
  ...((await orig()) as object),
  useKube: () => ({ ns: 'rook-ceph', ingresses: list(state.watched), ingressClasses: list([]) }),
  useAllIngresses: (on: boolean) => {
    state.listed = on;
    return list(on ? state.polled : []);
  },
}));

beforeEach(() => Object.assign(state, { mayRead: true, config: NOT_YET, polled: [], watched: [], listed: false }));

describe("the store page's cluster-wide Ingress list", () => {
  const listed = () => {
    renderHook(() => useK4allIngress());
    return state.listed;
  };

  it('waits for the access review and for the ClusterConfig', () => {
    state.mayRead = null;
    expect(listed()).toBe(false);
    state.mayRead = true;
    expect(listed()).toBe(false);
  });

  it('is not read when the ClusterConfig gives the domain', () => {
    state.config = { ...NOT_YET, loaded: true, data: CLUSTER_CONFIG };
    expect(listed()).toBe(false);
  });

  it('is read once the ClusterConfig gives none, cannot be read, or may not be', () => {
    state.config = { ...NOT_YET, loaded: true, data: OLD_CLUSTER_CONFIG };
    expect(listed()).toBe(true);
    state.config = { ...NOT_YET, loaded: true, error: 'unavailable' };
    expect(listed()).toBe(true);
    state.config = NOT_YET;
    state.mayRead = false;
    expect(listed()).toBe(true);
  });
});

describe("the Expose dialog's duplicate-host check", () => {
  const names = () => renderHook(() => useExposureContext({ name: 'test-store', namespace: 'rook-ceph' })).result.current.allIngresses?.map(i => i.metadata.name);

  it('no longer knows an Ingress removed from the Rook namespace, which the polled list still holds', () => {
    state.polled = [HEADLAMP_INGRESS, CAIRN_INGRESS];
    state.watched = [CAIRN_INGRESS];
    expect(names()).toEqual([HEADLAMP_INGRESS.metadata.name, CAIRN_INGRESS.metadata.name]);
    state.watched = [];
    expect(names()).toEqual([HEADLAMP_INGRESS.metadata.name]);
  });
});
