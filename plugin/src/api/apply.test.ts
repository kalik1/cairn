import { exposureIngress } from '../model/exposure';
import { CAIRN_INGRESS, STORE } from '../model/exposure.fixtures';
import { Obj } from '../model/types';
import { applyChange, pathOf } from './apply';

const { clusterRequest } = vi.hoisted(() => ({ clusterRequest: vi.fn() }));
vi.mock('@kinvolk/headlamp-plugin/lib', () => ({ ApiProxy: { clusterRequest }, Utils: {} }));

describe('API paths of the objects Cairn writes', () => {
  it("are an Ingress's collection and object path (plural ingresses)", () => {
    expect(pathOf(exposureIngress(STORE, { className: 'traefik', host: 's3.example.org' }), true)).toBe('/apis/networking.k8s.io/v1/namespaces/rook-ceph/ingresses');
    expect(pathOf(CAIRN_INGRESS)).toBe('/apis/networking.k8s.io/v1/namespaces/rook-ceph/ingresses/s3-test-store');
  });

  it('keep the plurals of the kinds written before', () => {
    expect(pathOf(STORE)).toBe('/apis/ceph.rook.io/v1/namespaces/rook-ceph/cephobjectstores/test-store');
    expect(pathOf({ apiVersion: 'storage.k8s.io/v1', kind: 'StorageClass', metadata: { name: 'ceph-rbd' } })).toBe('/apis/storage.k8s.io/v1/storageclasses/ceph-rbd');
  });
});

describe('an update', () => {
  const LAST_APPLIED = 'kubectl.kubernetes.io/last-applied-configuration';
  const ingress = (annotations: Record<string, string>): Obj => ({
    apiVersion: 'networking.k8s.io/v1',
    kind: 'Ingress',
    metadata: { name: 's3-public', namespace: 'rook-ceph', resourceVersion: '504', annotations },
    spec: { ingressClassName: 'traefik' },
  });

  it("sends a JSON Patch that adds the annotation and keeps kubectl's copy", async () => {
    clusterRequest.mockReset().mockResolvedValue({});
    await applyChange('update', ingress({ [LAST_APPLIED]: '{}', 'team.example.org/owner': 'storage' }), false, ingress({ [LAST_APPLIED]: '{}' }));
    expect(clusterRequest).toHaveBeenCalledTimes(1);
    const [path, init] = clusterRequest.mock.calls[0];
    expect(path).toBe('/apis/networking.k8s.io/v1/namespaces/rook-ceph/ingresses/s3-public');
    expect(init).toMatchObject({ method: 'PATCH', headers: { 'Content-Type': 'application/json-patch+json' } });
    expect(JSON.parse(init.body)).toEqual([{ op: 'add', path: '/metadata/annotations/team.example.org~1owner', value: 'storage' }]);
  });
});
