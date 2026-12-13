import {
  exposeBlocker,
  exposeConsequences,
  exposeOnCreateBlocker,
  ExposureContext,
  exposureIngress,
  exposureView,
  k4allIngress,
  NEW_EXPOSURE,
  storeEndpoints,
  storeExposures,
} from './exposure';
import {
  ARGO_INGRESS,
  CAIRN_INGRESS,
  CREATED_STORE,
  HEADLAMP_INGRESS,
  HTTPS_ONLY_STORE,
  K4ALL_CLASSES,
  K4ALL_INGRESSES,
  NGINX_CLASSES,
  OTHER_STORE_INGRESS,
  STORE,
} from './exposure.fixtures';
import { DEFAULT_STORE_FORM, objectStoreCR } from './object';

const TEST_STORE = { name: 'test-store', namespace: 'rook-ceph' };

/* The Expose dialog on a k4all cluster, for a user who may list Ingresses cluster-wide. */
const onK4all = (over: Partial<ExposureContext> = {}): ExposureContext => ({
  store: TEST_STORE,
  classes: K4ALL_CLASSES,
  k4all: k4allIngress({ k4all: true, ingresses: K4ALL_INGRESSES }),
  allIngresses: K4ALL_INGRESSES,
  ...over,
});

/* The same dialog on a cluster without k4all (ingress-nginx). */
const offK4all = (over: Partial<ExposureContext> = {}): ExposureContext => ({
  store: TEST_STORE,
  classes: NGINX_CLASSES,
  k4all: k4allIngress({ k4all: false, ingresses: [] }),
  allIngresses: [],
  ...over,
});

describe("k4all's ingress address and class", () => {
  it("reads the address from the dashboard host on Headlamp's Ingress, and the class traefik", () => {
    expect(k4allIngress({ k4all: true, ingresses: K4ALL_INGRESSES })).toEqual({ address: '192.0.2.10', className: 'traefik' });
  });

  it('knows neither without k4all, even when an Ingress carries the annotation', () => {
    expect(k4allIngress({ k4all: false, ingresses: K4ALL_INGRESSES })).toEqual({ address: null, className: null });
  });

  it('keeps the class but has no address when the dashboard host cannot be read', () => {
    expect(k4allIngress({ k4all: true, ingresses: [] })).toEqual({ address: null, className: 'traefik' });
    const odd = (host: string) => ({ ...HEADLAMP_INGRESS, metadata: { ...HEADLAMP_INGRESS.metadata, annotations: { 'k4all.magesgate.com/dashboard-host': host } } });
    expect(k4allIngress({ k4all: true, ingresses: [odd('dashboard.cp-1.example.com')] }).address).toBeNull();
    expect(k4allIngress({ k4all: true, ingresses: [odd('dashboard.192.0.2.300.nip.io')] }).address).toBeNull();
  });
});

describe('the IngressClass of the Expose form', () => {
  it("lists the cluster's classes, the default first, and preselects the default", () => {
    const v = exposureView(NEW_EXPOSURE, onK4all());
    expect(v.classes).toEqual([
      { name: 'traefik', controller: 'traefik.io/ingress-controller', isDefault: true },
      { name: 'nginx', controller: 'k8s.io/ingress-nginx', isDefault: false },
    ]);
    expect(v.choice.className).toBe('traefik');
    expect(exposureView(NEW_EXPOSURE, offK4all()).choice.className).toBe('nginx');
  });

  it('keeps the class the user picked', () => {
    expect(exposureView({ ...NEW_EXPOSURE, className: 'nginx' }, onK4all()).choice.className).toBe('nginx');
  });

  it('asks for a class when none is the default', () => {
    const twoNoDefault = K4ALL_CLASSES.map(c => ({ ...c, metadata: { ...c.metadata, annotations: {} } }));
    const v = exposureView(NEW_EXPOSURE, offK4all({ classes: twoNoDefault }));
    expect(v.choice.className).toBe('');
    expect(v.problems.className).toMatch(/choose/i);
  });

  it('says why there is nothing to choose', () => {
    expect(exposureView(NEW_EXPOSURE, offK4all({ classes: [] })).problems.className).toMatch(/no IngressClass/i);
    expect(exposureView(NEW_EXPOSURE, offK4all({ classes: null })).problems.className).toMatch(/role/i);
  });
});

describe('the host of the Expose form', () => {
  it("is prefilled on k4all as s3-<store>.<IP>.nip.io while k4all's class is selected", () => {
    expect(exposureView(NEW_EXPOSURE, onK4all()).choice.host).toBe('s3-test-store.192.0.2.10.nip.io');
  });

  it('is empty and required without k4all, with an example', () => {
    const v = exposureView(NEW_EXPOSURE, offK4all());
    expect(v.choice.host).toBe('');
    expect(v.placeholder).toBe('s3-test-store.example.com');
    expect(v.problems.host).toMatch(/type/i);
  });

  it('is empty and required on k4all when the address cannot be read', () => {
    const v = exposureView(NEW_EXPOSURE, onK4all({ k4all: k4allIngress({ k4all: true, ingresses: [] }) }));
    expect(v.choice.host).toBe('');
    expect(v.problems.host).toMatch(/type/i);
  });

  it("is cleared when the class changes away from k4all's while the user has not touched it", () => {
    expect(exposureView({ ...NEW_EXPOSURE, className: 'nginx' }, onK4all()).choice.host).toBe('');
    expect(exposureView({ ...NEW_EXPOSURE, className: 'traefik' }, onK4all()).choice.host).toBe('s3-test-store.192.0.2.10.nip.io');
  });

  it('is empty while the store has no name yet', () => {
    expect(exposureView(NEW_EXPOSURE, onK4all({ store: { name: '', namespace: 'rook-ceph' } })).choice.host).toBe('');
  });

  it('keeps a host the user typed whatever the class', () => {
    expect(exposureView({ className: 'nginx', host: 's3.example.org' }, onK4all()).choice.host).toBe('s3.example.org');
  });
});

describe('host problems', () => {
  const problem = (host: string) => exposureView({ ...NEW_EXPOSURE, host }, offK4all()).problems.host;

  it('accepts a DNS name', () => {
    expect(problem('s3.example.org')).toBeUndefined();
    expect(problem('s3-test-store.192.0.2.10.nip.io')).toBeUndefined();
  });

  it('refuses what is not a DNS name, and says why', () => {
    expect(problem('S3.example.org')).toMatch(/lowercase/i);
    expect(problem('*.s3.example.org')).toMatch(/wildcard/i);
    expect(problem('s3..example.org')).toMatch(/dot/i);
    expect(problem('-s3.example.org')).toMatch(/"-"/);
    expect(problem('s3_store.example.org')).toMatch(/letters, digits/i);
    expect(problem('192.0.2.10')).toMatch(/address/i);
    expect(problem('http://s3.example.org')).toBeTruthy();
    expect(problem(`${'a'.repeat(250)}.org`)).toMatch(/253/);
  });

  it('refuses the default host of a store whose name is too long for one DNS label', () => {
    const long = 'a'.repeat(61);
    const v = exposureView(NEW_EXPOSURE, onK4all({ store: { name: long, namespace: 'rook-ceph' } }));
    expect(v.choice.host).toBe(`s3-${long}.192.0.2.10.nip.io`);
    expect(v.problems.host).toMatch(/63/);
  });
});

describe('warnings and notes of the Expose form', () => {
  it('warns, without blocking, when another Ingress in the cluster uses the host', () => {
    const v = exposureView({ ...NEW_EXPOSURE, host: 'argo.192.0.2.10.nip.io' }, onK4all());
    expect(v.problems.host).toBeUndefined();
    expect(v.warnings).toEqual([expect.stringContaining('argocd/argocd-server')]);
  });

  it('counts the hosts of TLS sections too', () => {
    const tlsOnly = { ...ARGO_INGRESS, spec: { ...ARGO_INGRESS.spec, tls: [{ hosts: ['s3.example.org'], secretName: 'x' }] } };
    expect(exposureView({ ...NEW_EXPOSURE, host: 's3.example.org' }, onK4all({ allIngresses: [tlsOnly] })).warnings).toHaveLength(1);
  });

  it('has nothing to say about a free host', () => {
    expect(exposureView(NEW_EXPOSURE, onK4all()).warnings).toEqual([]);
  });

  it('skips the check when the user may not list Ingresses cluster-wide', () => {
    expect(exposureView({ ...NEW_EXPOSURE, host: 'argo.192.0.2.10.nip.io' }, onK4all({ allIngresses: null })).warnings).toEqual([]);
  });

  it("says on k4all that the controller's certificate is self-signed unless one was configured", () => {
    expect(exposureView(NEW_EXPOSURE, onK4all()).notes).toEqual([expect.stringMatching(/self-signed unless/)]);
    expect(exposureView(NEW_EXPOSURE, offK4all()).notes).toEqual([]);
  });
});

describe('the Ingress Expose creates', () => {
  it('is s3-<store> in the store namespace, owned by the store, routing the host to the http port of its Service', () => {
    const { choice } = exposureView(NEW_EXPOSURE, onK4all());
    expect(exposureIngress(STORE, choice)).toEqual({
      apiVersion: 'networking.k8s.io/v1',
      kind: 'Ingress',
      metadata: {
        name: 's3-test-store',
        namespace: 'rook-ceph',
        ownerReferences: [{ apiVersion: 'ceph.rook.io/v1', kind: 'CephObjectStore', name: 'test-store', uid: '00000000-0000-4000-8000-000500000001' }],
      },
      spec: {
        ingressClassName: 'traefik',
        rules: [
          {
            host: 's3-test-store.192.0.2.10.nip.io',
            http: { paths: [{ path: '/', pathType: 'Prefix', backend: { service: { name: 'rook-ceph-rgw-test-store', port: { name: 'http' } } } }] },
          },
        ],
      },
    });
  });

  it('carries the class and host the user chose', () => {
    const ing = exposureIngress(STORE, exposureView({ className: 'nginx', host: 's3.example.org' }, onK4all()).choice);
    expect(ing.spec.ingressClassName).toBe('nginx');
    expect(ing.spec.rules.map((r: any) => r.host)).toEqual(['s3.example.org']);
  });
});

describe('the Exposures of a store', () => {
  const inNs = [OTHER_STORE_INGRESS, CAIRN_INGRESS];

  it("finds Cairn's Exposure by its owner reference to the store, with its host, class and Exposed endpoints", () => {
    expect(storeExposures(STORE, [...K4ALL_INGRESSES, ...inNs])).toEqual([
      {
        ingress: CAIRN_INGRESS,
        kind: 'cairn',
        host: 's3-test-store.192.0.2.10.nip.io',
        className: 'traefik',
        endpoints: ['http://s3-test-store.192.0.2.10.nip.io', 'https://s3-test-store.192.0.2.10.nip.io'],
      },
    ]);
  });

  it('finds none for a store without one', () => {
    expect(storeExposures(STORE, [...K4ALL_INGRESSES, OTHER_STORE_INGRESS])).toEqual([]);
  });

  it('ignores an Ingress owned by an earlier store of the same name', () => {
    const stale = { ...CAIRN_INGRESS, metadata: { ...CAIRN_INGRESS.metadata, ownerReferences: [{ ...CAIRN_INGRESS.metadata.ownerReferences![0], uid: 'gone' }] } };
    expect(storeExposures(STORE, [stale])).toEqual([]);
  });

  it('ignores an Ingress in another namespace', () => {
    expect(storeExposures(STORE, [{ ...CAIRN_INGRESS, metadata: { ...CAIRN_INGRESS.metadata, namespace: 'apps' } }])).toEqual([]);
  });
});

describe('whether a store can be exposed', () => {
  it('can, once per store', () => {
    expect(exposeBlocker(STORE, [OTHER_STORE_INGRESS])).toBeNull();
    expect(exposeBlocker(STORE, [CAIRN_INGRESS])).toMatch(/already has/);
  });

  it('cannot when its gateways serve HTTPS only: the Service has no http port to route to', () => {
    expect(exposeBlocker(HTTPS_ONLY_STORE, [])).toMatch(/no http port/i);
  });

  it('cannot while another Ingress holds the name s3-<store>', () => {
    const handMade = { ...CAIRN_INGRESS, metadata: { name: 's3-test-store', namespace: 'rook-ceph', uid: 'x' } };
    expect(exposeBlocker(STORE, [handMade])).toMatch(/rook-ceph\/s3-test-store/);
  });

  it('cannot without the store uid, which the owner reference needs', () => {
    expect(exposeBlocker({ ...STORE, metadata: { name: 'test-store', namespace: 'rook-ceph' } }, [])).toMatch(/uid/);
  });
});

describe('what Expose means, for the change preview', () => {
  const lines = exposeConsequences(STORE, exposureView(NEW_EXPOSURE, onK4all()).choice).join('\n');

  it('says which controller serves which Exposed endpoints, and where it routes them', () => {
    expect(lines).toContain('traefik');
    expect(lines).toContain('http://s3-test-store.192.0.2.10.nip.io and https://s3-test-store.192.0.2.10.nip.io');
    expect(lines).toContain('rook-ceph-rgw-test-store, port http');
  });

  it("says https:// gets the controller's certificate and http:// is not redirected", () => {
    expect(lines).toMatch(/controller's own certificate/);
    expect(lines).toMatch(/no redirect/i);
  });

  it('says the Exposure goes with the store', () => {
    expect(lines).toMatch(/deleting test-store deletes it/i);
  });

  it('says bucket claims and users keep the Cluster endpoint', () => {
    expect(lines).toContain('keep the Cluster endpoint http://rook-ceph-rgw-test-store.rook-ceph.svc:80');
  });

  it('says where a nip.io host resolves', () => {
    expect(lines).toMatch(/nip\.io resolves .* to 192\.0\.2\.10/);
    expect(exposeConsequences(STORE, { className: 'nginx', host: 's3.example.org' }).join('\n')).not.toMatch(/nip\.io/);
  });
});

describe('the endpoints shown for a store, its users and its bucket claims', () => {
  it('are the Cluster endpoint Rook reports and the Exposed endpoints of its Exposures', () => {
    expect(storeEndpoints(STORE, [...K4ALL_INGRESSES, OTHER_STORE_INGRESS, CAIRN_INGRESS])).toEqual({
      cluster: ['http://rook-ceph-rgw-test-store.rook-ceph.svc:80'],
      exposed: ['http://s3-test-store.192.0.2.10.nip.io', 'https://s3-test-store.192.0.2.10.nip.io'],
    });
  });

  it('have no Exposed endpoint when the store has no Exposure', () => {
    expect(storeEndpoints(STORE, [...K4ALL_INGRESSES, OTHER_STORE_INGRESS]).exposed).toEqual([]);
  });

  it('list each Exposed endpoint once when two Exposures serve the same host', () => {
    const twin = { ...CAIRN_INGRESS, metadata: { ...CAIRN_INGRESS.metadata, name: 's3-test-store-twin', uid: '00000000-0000-4000-8000-000500000010' } };
    expect(storeEndpoints(STORE, [CAIRN_INGRESS, twin]).exposed).toEqual(['http://s3-test-store.192.0.2.10.nip.io', 'https://s3-test-store.192.0.2.10.nip.io']);
  });

  it('do not know the Exposed endpoints while the Ingresses cannot be read', () => {
    expect(storeEndpoints(STORE, null)).toEqual({ cluster: ['http://rook-ceph-rgw-test-store.rook-ceph.svc:80'], exposed: null });
  });
});

describe('exposing a store while creating it', () => {
  /* The store the create-store form is about to create: it does not exist yet, so it has no uid. */
  const NEW_STORE = objectStoreCR({ ...DEFAULT_STORE_FORM, name: 'test-store' });

  it('can, when no Ingress holds the name s3-<store> in its namespace', () => {
    expect(exposeOnCreateBlocker(NEW_STORE, [...K4ALL_INGRESSES, OTHER_STORE_INGRESS])).toBeNull();
    expect(exposeOnCreateBlocker(NEW_STORE, [{ ...CAIRN_INGRESS, metadata: { ...CAIRN_INGRESS.metadata, namespace: 'apps' } }])).toBeNull();
  });

  it('cannot while an Ingress holds the name s3-<store>, even one an earlier store of that name owned', () => {
    const handMade = { ...CAIRN_INGRESS, metadata: { name: 's3-test-store', namespace: 'rook-ceph', uid: 'x' } };
    expect(exposeOnCreateBlocker(NEW_STORE, [handMade])).toMatch(/rook-ceph\/s3-test-store/);
    expect(exposeOnCreateBlocker(NEW_STORE, [CAIRN_INGRESS])).toMatch(/rook-ceph\/s3-test-store/);
  });

  it('exposes the store the API server just created, owned through the uid of its answer', () => {
    const { choice } = exposureView(NEW_EXPOSURE, onK4all());
    expect(exposeBlocker(CREATED_STORE, K4ALL_INGRESSES)).toBeNull();
    const ing = exposureIngress(CREATED_STORE, choice);
    expect(ing.metadata.ownerReferences).toEqual([{ apiVersion: 'ceph.rook.io/v1', kind: 'CephObjectStore', name: 'test-store', uid: '00000000-0000-4000-8000-000500000009' }]);
    expect(storeExposures(CREATED_STORE, [ing]).map(x => x.host)).toEqual(['s3-test-store.192.0.2.10.nip.io']);
  });

  it('says bucket claims keep the Cluster endpoint before Rook reports it', () => {
    const lines = exposeConsequences(CREATED_STORE, exposureView(NEW_EXPOSURE, onK4all()).choice).join('\n');
    expect(lines).toContain('keep the Cluster endpoint: give the Exposed endpoint');
    expect(lines).not.toMatch(/undefined/);
  });
});
