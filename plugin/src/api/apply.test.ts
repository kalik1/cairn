import { exposureIngress } from '../model/exposure';
import { CAIRN_INGRESS, STORE } from '../model/exposure.fixtures';
import { pathOf } from './apply';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({ ApiProxy: {}, Utils: {} }));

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
