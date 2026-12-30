import fs from 'fs';
import yaml from 'js-yaml';
import path from 'path';

// Each GitHub Release carries cairn-cluster.yaml, distribution/rbac.yaml as
// it is (.github/scripts/cluster-bundles.sh), which distributions install
// with the plugin (k4all v2.7.0 and later). It must apply on any cluster,
// whatever namespace Rook runs in: cluster-wide roles only, no binding.

interface Rule {
  apiGroups: string[];
  resources: string[];
  verbs: string[];
}

interface K8sObject {
  kind: string;
  metadata: { name: string; namespace?: string; labels?: Record<string, string> };
  rules?: Rule[];
  aggregationRule?: { clusterRoleSelectors: { matchLabels: Record<string, string> }[] };
}

const rbac = (yaml.loadAll(fs.readFileSync(path.resolve('..', 'distribution', 'rbac.yaml'), 'utf8')) as K8sObject[]).filter(
  Boolean
);

describe('cairn-cluster.yaml', () => {
  it('holds the three roles', () => {
    expect(rbac.filter(o => o.kind === 'ClusterRole').map(o => o.metadata.name)).toEqual(
      expect.arrayContaining(['cairn-viewer', 'cairn-editor', 'cairn-admin'])
    );
  });

  it('holds nothing namespaced and no binding', () => {
    expect(rbac.filter(o => o.metadata.namespace || o.kind !== 'ClusterRole').map(o => `${o.kind}/${o.metadata.name}`)).toEqual([]);
  });
});

/**
 * The rules a ClusterRole ends up with: its own, or, with an aggregationRule
 * (cairn-editor), those of every other role that one of its selectors
 * matches by label, as the cluster's aggregation controller fills them in.
 */
const rulesOf = (role: string, roles: K8sObject[]): Rule[] => {
  const r = roles.find(o => o.kind === 'ClusterRole' && o.metadata.name === role);
  const selectors = r?.aggregationRule?.clusterRoleSelectors;
  if (!selectors) return r?.rules ?? [];
  const matches = (o: K8sObject) => selectors.some(s => Object.entries(s.matchLabels).every(([k, v]) => o.metadata.labels?.[k] === v));
  const others = roles.filter(o => o !== r);
  return others.filter(matches).flatMap(o => rulesOf(o.metadata.name, others));
};

/** The verbs a role grants on a resource of an API group, aggregated rules included. */
const verbs = (role: string, group: string, resource: string, roles = rbac) => {
  const out = rulesOf(role, roles).filter(r => r.apiGroups.includes(group) && (r.resources.includes(resource) || r.resources.includes('*'))).flatMap(r => r.verbs);
  return [...new Set(out)].sort();
};

describe("cairn-editor's rules, by label aggregation", () => {
  it('are those of cairn-viewer and cairn-editor-rules, and none of cairn-admin', () => {
    const own = (role: string) => rbac.find(o => o.metadata.name === role)?.rules ?? [];
    expect(rulesOf('cairn-editor', rbac)).toEqual([...own('cairn-viewer'), ...own('cairn-editor-rules')]);
  });

  it('would hold the Ingress writes of cairn-admin if that carried an editor or viewer label', () => {
    for (const label of [{ 'cairn.magesgate.com/role': 'viewer' }, { 'cairn.magesgate.com/part': 'editor' }]) {
      const roles = rbac.map(o => (o.metadata.name === 'cairn-admin' ? { ...o, metadata: { ...o.metadata, labels: { ...o.metadata.labels, ...label } } } : o));
      expect(verbs('cairn-editor', 'networking.k8s.io', 'ingresses', roles)).toContain('create');
    }
  });
});

describe('Exposures (Ingresses)', () => {
  it('cairn-viewer reads Ingresses and IngressClasses', () => {
    expect(verbs('cairn-viewer', 'networking.k8s.io', 'ingresses')).toEqual(['get', 'list', 'watch']);
    expect(verbs('cairn-viewer', 'networking.k8s.io', 'ingressclasses')).toEqual(['get', 'list', 'watch']);
  });

  it('cairn-admin, bound in the Rook namespace, writes Ingresses', () => {
    expect(verbs('cairn-admin', 'networking.k8s.io', 'ingresses')).toEqual(['create', 'delete', 'patch', 'update']);
  });

  it('no cluster-wide role writes Ingresses: an editor could expose any Service', () => {
    for (const role of ['cairn-viewer', 'cairn-editor', 'cairn-editor-rules'])
      expect(verbs(role, 'networking.k8s.io', 'ingresses').filter(v => !['get', 'list', 'watch'].includes(v))).toEqual([]);
    expect(verbs('cairn-admin', 'networking.k8s.io', 'ingressclasses')).toEqual([]);
  });
});

describe("Exposure TLS (cert-manager's issuers and Certificates)", () => {
  it('cairn-viewer reads ClusterIssuers, Issuers and Certificates', () => {
    for (const resource of ['clusterissuers', 'issuers', 'certificates']) expect(verbs('cairn-viewer', 'cert-manager.io', resource)).toEqual(['get', 'list', 'watch']);
  });

  it('no role writes them: cert-manager issues the certificate from the Ingress', () => {
    for (const role of ['cairn-viewer', 'cairn-editor', 'cairn-editor-rules', 'cairn-admin'])
      for (const resource of ['clusterissuers', 'issuers', 'certificates'])
        expect(verbs(role, 'cert-manager.io', resource).filter(v => !['get', 'list', 'watch'].includes(v))).toEqual([]);
  });
});

describe('Virtual-host style on an Exposure', () => {
  it("patches the store's hosting.dnsNames: an editor right, not a viewer's", () => {
    expect(verbs('cairn-editor', 'ceph.rook.io', 'cephobjectstores')).toContain('patch');
    expect(verbs('cairn-viewer', 'ceph.rook.io', 'cephobjectstores')).not.toContain('patch');
  });
});

describe("k4all's ingress domain and class (the ClusterConfig status)", () => {
  it("cairn-viewer reads k4all's ClusterConfigs: a rule that grants nothing where k4all is absent", () => {
    expect(verbs('cairn-viewer', 'k4all.magesgate.com', 'clusterconfigs')).toEqual(['get', 'list', 'watch']);
  });

  it('no role writes them, nor reads any other k4all resource', () => {
    for (const role of ['cairn-viewer', 'cairn-editor', 'cairn-editor-rules', 'cairn-admin'])
      expect(verbs(role, 'k4all.magesgate.com', 'clusterconfigs').filter(v => !['get', 'list', 'watch'].includes(v))).toEqual([]);
    const k4allRules = rbac.flatMap(o => o.rules ?? []).filter(r => r.apiGroups.includes('k4all.magesgate.com'));
    expect(k4allRules.map(r => r.resources)).toEqual([['clusterconfigs']]);
  });
});
