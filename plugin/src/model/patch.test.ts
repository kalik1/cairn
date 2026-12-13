import { deepEqual, jsonPatch, updatePatch } from './patch';
import { Obj } from './types';

describe('jsonPatch', () => {
  it('tests and replaces changed leaves only', () => {
    const before = { spec: { a: 1, b: { c: 2 }, keep: [1, 2] }, metadata: { name: 'x' } };
    const after = { spec: { a: 1, b: { c: 3 }, keep: [1, 2] }, metadata: { name: 'x' } };
    expect(jsonPatch(before, after)).toEqual([
      { op: 'test', path: '/spec/b/c', value: 2 },
      { op: 'replace', path: '/spec/b/c', value: 3 },
    ]);
  });

  it('adds and removes keys, escaping / and ~', () => {
    const ops = jsonPatch({ spec: { 'a/b': 1, gone: true } }, { spec: { 'a/b': 1, 'x~y': { policy: 'mute' } } });
    expect(ops).toEqual([
      { op: 'test', path: '/spec/gone', value: true },
      { op: 'remove', path: '/spec/gone' },
      { op: 'add', path: '/spec/x~0y', value: { policy: 'mute' } },
    ]);
  });

  it('replaces arrays as a whole', () => {
    const ops = jsonPatch({ spec: { nodes: [{ name: 'a' }] } }, { spec: { nodes: [{ name: 'a' }, { name: 'b' }] } });
    expect(ops[0]).toEqual({ op: 'test', path: '/spec/nodes', value: [{ name: 'a' }] });
    expect(ops[1]).toMatchObject({ op: 'replace', path: '/spec/nodes' });
  });

  it('adds a missing section and returns nothing when equal', () => {
    expect(jsonPatch({ spec: {} }, { spec: { healthCheck: { x: 1 } } })).toEqual([{ op: 'add', path: '/spec/healthCheck', value: { x: 1 } }]);
    expect(jsonPatch({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toEqual([]);
    expect(deepEqual({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
  });
});

describe('updatePatch', () => {
  /* An Ingress made with kubectl apply: kubectl keeps its copy of the object in an annotation the change preview hides. */
  const LAST_APPLIED = 'kubectl.kubernetes.io/last-applied-configuration';
  const copy = '{"apiVersion":"networking.k8s.io/v1","kind":"Ingress","metadata":{"name":"s3-public","namespace":"rook-ceph"}}';
  const applied = (annotations: Record<string, string>): Obj => ({
    apiVersion: 'networking.k8s.io/v1',
    kind: 'Ingress',
    metadata: { name: 's3-public', namespace: 'rook-ceph', uid: '00000000-0000-4000-8000-000500000004', resourceVersion: '504', annotations },
    spec: { ingressClassName: 'traefik' },
  });

  it("adds an annotation next to kubectl's copy, not over it", () => {
    const before = applied({ [LAST_APPLIED]: copy });
    const after = applied({ [LAST_APPLIED]: copy, 'team.example.org/owner': 'storage' });
    expect(updatePatch(before, after)).toEqual([{ op: 'add', path: '/metadata/annotations/team.example.org~1owner', value: 'storage' }]);
  });

  it("removes the last annotation shown and keeps kubectl's copy, so the test matches the live object", () => {
    const before = applied({ [LAST_APPLIED]: copy, 'team.example.org/owner': 'storage' });
    const after = applied({ [LAST_APPLIED]: copy });
    expect(updatePatch(before, after)).toEqual([
      { op: 'test', path: '/metadata/annotations/team.example.org~1owner', value: 'storage' },
      { op: 'remove', path: '/metadata/annotations/team.example.org~1owner' },
    ]);
  });

  it("leaves kubectl's copy alone when the edited object was built without it", () => {
    const before = applied({ [LAST_APPLIED]: copy, 'team.example.org/owner': 'storage' });
    const rebuilt = (annotations?: Record<string, string>): Obj => ({ ...before, metadata: { name: 's3-public', namespace: 'rook-ceph', ...(annotations ? { annotations } : {}) } });
    expect(updatePatch(before, rebuilt({ 'team.example.org/owner': 'apps' }))).toEqual([
      { op: 'test', path: '/metadata/annotations/team.example.org~1owner', value: 'storage' },
      { op: 'replace', path: '/metadata/annotations/team.example.org~1owner', value: 'apps' },
    ]);
    expect(updatePatch(before, rebuilt())).toEqual([
      { op: 'test', path: '/metadata/annotations/team.example.org~1owner', value: 'storage' },
      { op: 'remove', path: '/metadata/annotations/team.example.org~1owner' },
    ]);
  });

  it("patches a Rook CR applied with kubectl in its spec only, whatever its status and server fields", () => {
    const pool = (replicas: number, status: string): Obj => ({
      apiVersion: 'ceph.rook.io/v1',
      kind: 'CephBlockPool',
      metadata: { name: 'replicapool', namespace: 'rook-ceph', resourceVersion: status === 'Ready' ? '900' : '901', generation: 2, annotations: { [LAST_APPLIED]: '{"kind":"CephBlockPool"}' } },
      spec: { replicated: { size: replicas } },
      status: { phase: status },
    });
    expect(updatePatch(pool(3, 'Ready'), pool(2, 'Progressing'))).toEqual([
      { op: 'test', path: '/spec/replicated/size', value: 3 },
      { op: 'replace', path: '/spec/replicated/size', value: 2 },
    ]);
  });

  it('adds the first annotation of an object without any as a map, as before', () => {
    const sc: Obj = { apiVersion: 'storage.k8s.io/v1', kind: 'StorageClass', metadata: { name: 'ceph-rbd', uid: '00000000-0000-4000-8000-000000000001' }, provisioner: 'rook-ceph.rbd.csi.ceph.com' } as Obj;
    const def = { ...sc, metadata: { ...sc.metadata, annotations: { 'storageclass.kubernetes.io/is-default-class': 'true' } } };
    expect(updatePatch(sc, def)).toEqual([{ op: 'add', path: '/metadata/annotations', value: { 'storageclass.kubernetes.io/is-default-class': 'true' } }]);
    expect(updatePatch(def, sc)).toEqual([
      { op: 'test', path: '/metadata/annotations', value: { 'storageclass.kubernetes.io/is-default-class': 'true' } },
      { op: 'remove', path: '/metadata/annotations' },
    ]);
  });
});
