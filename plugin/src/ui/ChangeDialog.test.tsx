import { actorNote } from './ChangeDialog';

/* The line under a change preview's diff: who acts on the change. */
describe('who acts on a change', () => {
  const INGRESS = { apiVersion: 'networking.k8s.io/v1', kind: 'Ingress' };

  it('says the ingress controller stops serving an Ingress that is deleted', () => {
    expect(actorNote(INGRESS, 'delete')).toBe('The ingress controller of its class stops serving it.');
  });

  it('says the ingress controller serves an Ingress that is created or changed', () => {
    for (const op of ['create', 'update'] as const) expect(actorNote(INGRESS, op)).toBe('The ingress controller of its class serves it.');
  });

  it('speaks of buckets for a bucket StorageClass, of volumes for a CSI one', () => {
    const CLASS = { apiVersion: 'storage.k8s.io/v1', kind: 'StorageClass' };
    expect(actorNote({ ...CLASS, provisioner: 'rook-ceph.ceph.rook.io/bucket' }, 'create')).toBe(
      "Rook's bucket provisioner uses it for new bucket claims; existing buckets keep what they were made with."
    );
    expect(actorNote({ ...CLASS, provisioner: 'rook-ceph.rbd.csi.ceph.com' }, 'create')).toMatch(/^The CSI driver uses it for new volumes/);
  });
});
