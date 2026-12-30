import {
  addHostStep,
  bucketNameNote,
  certificateState,
  changeConsequences,
  changeForm,
  changePlan,
  dnsNamesConsequences,
  dnsNamesUpdate,
  exposeBlocker,
  exposeConsequences,
  exposeOnCreateBlocker,
  exposePlan,
  Exposure,
  ExposureContext,
  ExposureForm,
  exposureIngress,
  exposureUpdate,
  exposureView,
  k4allIngress,
  NEW_EXPOSURE,
  ownedIngress,
  refusedHostWarning,
  removeConsequences,
  removePlan,
  staleHost,
  storeDeleteConsequences,
  storeEndpoints,
  storeExposures,
} from './exposure';
import {
  ADVERTISED_STORE,
  ARGO_INGRESS,
  CAIRN_INGRESS,
  CERT_FAILED,
  CERT_READY,
  CERT_WAITING,
  CLUSTER_CONFIG,
  CLUSTER_ISSUERS,
  clusterConfigWith,
  CREATED_STORE,
  HAND_MADE_INGRESS,
  HEADLAMP_INGRESS,
  HTTPS_ONLY_STORE,
  K4ALL_CLASSES,
  K4ALL_INGRESSES,
  NGINX_CLASSES,
  NOT_READY_ISSUER,
  OLD_CLUSTER_CONFIG,
  OTHER_STORE_INGRESS,
  SHARED_INGRESS,
  STORE,
  STORE_NS_ISSUER,
  VHOST_INGRESS,
  VHOST_NAMES,
  VHOST_STORE,
} from './exposure.fixtures';
import { DEFAULT_STORE_FORM, objectStoreCR } from './object';
import { updatePatch } from './patch';
import { Obj } from './types';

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

/* Headlamp's Ingress with another dashboard host. */
const dashboardAt = (host: string): Obj => ({ ...HEADLAMP_INGRESS, metadata: { ...HEADLAMP_INGRESS.metadata, annotations: { 'k4all.magesgate.com/dashboard-host': host } } });

describe("k4all's ingress domain and class", () => {
  it("takes the domain and the class from the operator's ClusterConfig status when it publishes them", () => {
    expect(k4allIngress({ k4all: true, clusterConfig: CLUSTER_CONFIG, ingresses: K4ALL_INGRESSES })).toEqual({ domain: '192.0.2.10.nip.io', className: 'traefik' });
    // The status wins over the dashboard host, which a reconcile may not have caught up with yet.
    const moved = clusterConfigWith({ ip: '198.51.100.20', domain: '198.51.100.20.nip.io', className: 'nginx' });
    expect(k4allIngress({ k4all: true, clusterConfig: moved, ingresses: K4ALL_INGRESSES })).toEqual({ domain: '198.51.100.20.nip.io', className: 'nginx' });
  });

  it('takes a domain that is not nip.io as it is, such as one the admin chose', () => {
    const chosen = clusterConfigWith({ ip: '192.0.2.10', domain: 'apps.example.com', className: 'traefik' });
    expect(k4allIngress({ k4all: true, clusterConfig: chosen, ingresses: [] })).toEqual({ domain: 'apps.example.com', className: 'traefik' });
  });

  it("falls back, with an older operator, to the dashboard host on Headlamp's Ingress without dashboard., and the class traefik", () => {
    const older = { domain: '192.0.2.10.nip.io', className: 'traefik' };
    expect(k4allIngress({ k4all: true, clusterConfig: OLD_CLUSTER_CONFIG, ingresses: K4ALL_INGRESSES })).toEqual(older);
    // No ClusterConfig read: no right to get it (403), no CRD (404), still reading.
    expect(k4allIngress({ k4all: true, clusterConfig: null, ingresses: K4ALL_INGRESSES })).toEqual(older);
    expect(k4allIngress({ k4all: true, ingresses: K4ALL_INGRESSES })).toEqual(older);
  });

  it('falls back to a dashboard host that is not nip.io either, as it is', () => {
    expect(k4allIngress({ k4all: true, clusterConfig: OLD_CLUSTER_CONFIG, ingresses: [dashboardAt('dashboard.apps.example.com')] })).toEqual({
      domain: 'apps.example.com',
      className: 'traefik',
    });
  });

  it('takes each field the status lacks from the fallback', () => {
    const domainOnly = clusterConfigWith({ ip: '198.51.100.20', domain: '198.51.100.20.nip.io' });
    expect(k4allIngress({ k4all: true, clusterConfig: domainOnly, ingresses: K4ALL_INGRESSES })).toEqual({ domain: '198.51.100.20.nip.io', className: 'traefik' });
    const classOnly = clusterConfigWith({ className: 'nginx' });
    expect(k4allIngress({ k4all: true, clusterConfig: classOnly, ingresses: K4ALL_INGRESSES })).toEqual({ domain: '192.0.2.10.nip.io', className: 'nginx' });
    // A domain no host can end with is no domain.
    const bad = clusterConfigWith({ ip: '192.0.2.10', domain: '*.apps.example.com', className: 'traefik' });
    expect(k4allIngress({ k4all: true, clusterConfig: bad, ingresses: K4ALL_INGRESSES }).domain).toBe('192.0.2.10.nip.io');
  });

  it("takes the dashboard host only from Headlamp's Ingress, named headlamp, in whatever namespace k4all runs Headlamp", () => {
    const copied = { ...ARGO_INGRESS, metadata: { ...ARGO_INGRESS.metadata, annotations: { 'k4all.magesgate.com/dashboard-host': 'dashboard.198.51.100.7.nip.io' } } };
    expect(k4allIngress({ k4all: true, ingresses: [copied] }).domain).toBeNull();
    expect(k4allIngress({ k4all: true, ingresses: [copied, HEADLAMP_INGRESS] }).domain).toBe('192.0.2.10.nip.io');
    const moved = { ...HEADLAMP_INGRESS, metadata: { ...HEADLAMP_INGRESS.metadata, namespace: 'dashboards' } };
    expect(k4allIngress({ k4all: true, ingresses: [moved] }).domain).toBe('192.0.2.10.nip.io');
  });

  it('knows neither without k4all, even when an Ingress carries the annotation or a ClusterConfig is passed', () => {
    expect(k4allIngress({ k4all: false, ingresses: K4ALL_INGRESSES })).toEqual({ domain: null, className: null });
    expect(k4allIngress({ k4all: false, clusterConfig: CLUSTER_CONFIG, ingresses: K4ALL_INGRESSES })).toEqual({ domain: null, className: null });
  });

  it('keeps the class but has no domain when neither the status nor the dashboard host gives one', () => {
    expect(k4allIngress({ k4all: true, clusterConfig: OLD_CLUSTER_CONFIG, ingresses: [] })).toEqual({ domain: null, className: 'traefik' });
    for (const host of ['apps.example.com', 'dashboard.', 'dashboard.Apps.example.com', 'dashboard.apps..example.com', 'dashboard.192.0.2.10'])
      expect(k4allIngress({ k4all: true, ingresses: [dashboardAt(host)] }).domain).toBeNull();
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

  it('says it is reading the classes, or could not, rather than that there is none, and blocks until it has them', () => {
    const reading = exposureView(NEW_EXPOSURE, offK4all({ classes: 'loading' }));
    expect(reading.problems.className).toMatch(/^Reading the IngressClasses/);
    const failed = exposureView(NEW_EXPOSURE, offK4all({ classes: 'failed' }));
    expect(failed.problems.className).toMatch(/could not read the IngressClasses/);
    for (const v of [reading, failed]) {
      expect(v.classes).toEqual([]);
      expect(v.problems.className).not.toMatch(/no IngressClass/i);
    }
  });
});

describe('the host of the Expose form', () => {
  it("is prefilled on k4all as s3-<store>.<ingress domain> while k4all's class is selected", () => {
    expect(exposureView(NEW_EXPOSURE, onK4all()).choice.host).toBe('s3-test-store.192.0.2.10.nip.io');
    expect(exposureView(NEW_EXPOSURE, onK4all({ k4all: k4allIngress({ k4all: true, clusterConfig: CLUSTER_CONFIG, ingresses: [] }) })).choice.host).toBe(
      's3-test-store.192.0.2.10.nip.io'
    );
  });

  it("takes the domain and k4all's class from the operator's status: a domain that is not nip.io, and the class it names", () => {
    const k4all = k4allIngress({ k4all: true, clusterConfig: clusterConfigWith({ ip: '192.0.2.10', domain: 'apps.example.com', className: 'nginx' }), ingresses: K4ALL_INGRESSES });
    // traefik is the cluster's default class, but the operator names nginx as k4all's: no host until it is chosen.
    expect(exposureView(NEW_EXPOSURE, onK4all({ k4all })).choice.host).toBe('');
    expect(exposureView({ ...NEW_EXPOSURE, className: 'nginx' }, onK4all({ k4all })).choice.host).toBe('s3-test-store.apps.example.com');
  });

  it('falls back to the dashboard host when it is not nip.io either', () => {
    const k4all = k4allIngress({ k4all: true, clusterConfig: OLD_CLUSTER_CONFIG, ingresses: [dashboardAt('dashboard.apps.example.com')] });
    expect(exposureView(NEW_EXPOSURE, onK4all({ k4all })).choice.host).toBe('s3-test-store.apps.example.com');
  });

  it('is empty and required without k4all, with an example', () => {
    const v = exposureView(NEW_EXPOSURE, offK4all());
    expect(v.choice.host).toBe('');
    expect(v.placeholder).toBe('s3-test-store.example.com');
    expect(v.problems.host).toMatch(/type/i);
  });

  it('is empty and required on k4all when the domain cannot be read', () => {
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

/* An Issuer of another namespace: the store's Exposure cannot use it. */
const APPS_ISSUER = { ...STORE_NS_ISSUER, metadata: { ...STORE_NS_ISSUER.metadata, name: 'apps-selfsigned', namespace: 'apps' } };

/* The Expose dialog on k4all with cert-manager installed. */
const withCertManager = (over: Partial<ExposureContext> = {}) => onK4all({ clusterIssuers: CLUSTER_ISSUERS, issuers: [STORE_NS_ISSUER, APPS_ISSUER], ...over });

describe('the TLS choice of the Expose form', () => {
  const lca = { mode: 'issuer', issuer: { kind: 'ClusterIssuer', name: 'lab-ca' } } as const;

  it("offers only the controller's certificate when cert-manager is not served, and nothing breaks", () => {
    for (const ctx of [onK4all(), onK4all({ clusterIssuers: 'missing', issuers: 'missing' })]) {
      const v = exposureView(NEW_EXPOSURE, ctx);
      expect(v.tls.map(o => o.label)).toEqual(["Controller's certificate"]);
      expect(v.choice.tls).toEqual({ mode: 'controller' });
      expect(v.problems).toEqual({});
    }
    expect(exposureView(NEW_EXPOSURE, onK4all({ clusterIssuers: 'missing', issuers: 'missing' })).tlsHelp).toMatch(/cert-manager is not installed/);
  });

  it("lists the controller's certificate, the Ready ClusterIssuers and the Issuers of the store's namespace, and starts on the controller's", () => {
    const v = exposureView(NEW_EXPOSURE, withCertManager());
    expect(v.tls.map(o => [o.label, o.detail])).toEqual([
      ["Controller's certificate", null],
      ['ClusterIssuer lab-ca', 'CA'],
      ['ClusterIssuer lab-selfsigned', 'self-signed'],
      ['ClusterIssuer letsencrypt-dns', 'ACME, DNS-01'],
      ['ClusterIssuer letsencrypt-http', 'ACME, HTTP-01'],
      ['Issuer storage-selfsigned', 'self-signed'],
    ]);
    expect(v.choice.tls).toEqual({ mode: 'controller' });
    expect(v.tlsHelp).toMatch(/not Ready.*broken-ca/);
  });

  it('tells ACME issuers, and those with a DNS-01 solver, from the others', () => {
    const v = exposureView(NEW_EXPOSURE, withCertManager());
    const facts = (name: string) => v.tls.find(o => o.tls.mode === 'issuer' && o.tls.issuer.name === name);
    expect(facts('letsencrypt-dns')).toMatchObject({ acme: true, dns01: true });
    expect(facts('letsencrypt-http')).toMatchObject({ acme: true, dns01: false });
    expect(facts('lab-ca')).toMatchObject({ acme: false, dns01: false });
  });

  it('keeps the issuer the user picked', () => {
    expect(exposureView({ ...NEW_EXPOSURE, tls: lca }, withCertManager()).choice.tls).toEqual(lca);
  });

  it('offers the Issuers when the role may not list ClusterIssuers, and says so', () => {
    const v = exposureView(NEW_EXPOSURE, withCertManager({ clusterIssuers: 'denied' }));
    expect(v.tls.map(o => o.label)).toEqual(["Controller's certificate", 'Issuer storage-selfsigned']);
    expect(v.tlsHelp).toMatch(/role does not allow listing ClusterIssuers/);
  });

  it('says why no issuer is offered', () => {
    expect(exposureView(NEW_EXPOSURE, withCertManager({ clusterIssuers: 'denied', issuers: 'denied' })).tlsHelp).toMatch(/role does not allow/);
    expect(exposureView(NEW_EXPOSURE, withCertManager({ clusterIssuers: [NOT_READY_ISSUER], issuers: [] })).tlsHelp).toMatch(/no Ready issuer/i);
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

describe('an ACME issuer for a nip.io host on a private address', () => {
  const acme = (name: string) => ({ mode: 'issuer', issuer: { kind: 'ClusterIssuer', name } } as const);
  const warnings = (host: string | null, tls: ExposureForm['tls'], ctx = withCertManager()) => exposureView({ ...NEW_EXPOSURE, host, tls }, ctx).warnings;
  /* k4all on a LAN: the dashboard host carries a private address. */
  const lanHeadlamp = { ...HEADLAMP_INGRESS, metadata: { ...HEADLAMP_INGRESS.metadata, annotations: { 'k4all.magesgate.com/dashboard-host': 'dashboard.10.0.0.5.nip.io' } } };

  it('raises a warning: the ACME server cannot check the name, over HTTP-01 or DNS-01', () => {
    expect(warnings('s3-test-store.192.168.1.20.nip.io', acme('letsencrypt-http'))).toEqual([expect.stringMatching(/letsencrypt-http is an ACME issuer.*192\.168\.1\.20.*private/)]);
    expect(warnings('s3-test-store.10.0.0.5.nip.io', acme('letsencrypt-dns'))).toEqual([expect.stringMatching(/letsencrypt-dns is an ACME issuer/)]);
    expect(warnings('s3-test-store.172.20.0.9.nip.io', acme('letsencrypt-http'))).toHaveLength(1);
  });

  it("warns for k4all's prefilled host on a LAN address", () => {
    const ctx = withCertManager({ k4all: k4allIngress({ k4all: true, ingresses: [lanHeadlamp] }) });
    expect(exposureView({ ...NEW_EXPOSURE, tls: acme('letsencrypt-http') }, ctx).choice.host).toBe('s3-test-store.10.0.0.5.nip.io');
    expect(warnings(null, acme('letsencrypt-http'), ctx)).toHaveLength(1);
  });

  it('stays quiet for a public address, a name of your own, or an issuer that is not ACME', () => {
    expect(warnings('s3-test-store.192.0.2.10.nip.io', acme('letsencrypt-http'))).toEqual([]);
    expect(warnings('s3.example.org', acme('letsencrypt-http'))).toEqual([]);
    expect(warnings('s3-test-store.192.168.1.20.nip.io', acme('lab-ca'))).toEqual([]);
    expect(warnings('s3-test-store.192.168.1.20.nip.io', { mode: 'controller' })).toEqual([]);
  });
});

describe('an ingress-nginx class with a TLS section', () => {
  const lca = { mode: 'issuer', issuer: { kind: 'ClusterIssuer', name: 'lab-ca' } } as const;
  const SSL_REDIRECT = 'nginx.ingress.kubernetes.io/ssl-redirect';
  const warnings = (f: Partial<ExposureForm>) => exposureView({ ...NEW_EXPOSURE, host: 's3.example.org', ...f }, withCertManager()).warnings;

  it('warns that the controller redirects http:// to https://, and names the annotation that stops it', () => {
    expect(warnings({ className: 'nginx', tls: lca })).toEqual([expect.stringMatching(/redirects http:\/\/.*nginx\.ingress\.kubernetes\.io\/ssl-redirect/)]);
  });

  it('stays quiet once the annotation says "false", on Traefik, and without a TLS section', () => {
    expect(warnings({ className: 'nginx', tls: lca, annotations: [{ key: SSL_REDIRECT, value: 'false' }] })).toEqual([]);
    expect(warnings({ className: 'traefik', tls: lca })).toEqual([]);
    expect(warnings({ className: 'nginx', tls: { mode: 'controller' } })).toEqual([]);
  });
});

describe('the Ingress Expose creates with an issuer', () => {
  const lca = { mode: 'issuer', issuer: { kind: 'ClusterIssuer', name: 'lab-ca' } } as const;
  const choiceOf = (f: Partial<ExposureForm>) => exposureView({ ...NEW_EXPOSURE, ...f }, withCertManager()).choice;

  it("carries cert-manager's annotation and a TLS section with the host and the Secret s3-<store>-tls, and nothing that makes it TLS-only or redirects", () => {
    const ing = exposureIngress(STORE, choiceOf({ tls: lca }));
    expect(ing.metadata.annotations).toEqual({ 'cert-manager.io/cluster-issuer': 'lab-ca' });
    expect(ing.spec.tls).toEqual([{ hosts: ['s3-test-store.192.0.2.10.nip.io'], secretName: 's3-test-store-tls' }]);
    expect(ing.spec.rules).toEqual(exposureIngress(STORE, choiceOf({})).spec.rules);
  });

  it("names an Issuer of the store's namespace with its own annotation", () => {
    const ing = exposureIngress(STORE, choiceOf({ tls: { mode: 'issuer', issuer: { kind: 'Issuer', name: 'storage-selfsigned' } } }));
    expect(ing.metadata.annotations).toEqual({ 'cert-manager.io/issuer': 'storage-selfsigned' });
    expect(ing.spec.tls).toHaveLength(1);
  });

  it("has no TLS section and no annotation with the controller's certificate", () => {
    const ing = exposureIngress(STORE, choiceOf({ tls: { mode: 'controller' } }));
    expect(ing.metadata.annotations).toBeUndefined();
    expect(ing.spec.tls).toBeUndefined();
  });

  it("lets the user's annotation win over Cairn's on the same key, and says so", () => {
    const annotations = [{ key: 'cert-manager.io/cluster-issuer', value: 'letsencrypt-http' }];
    const v = exposureView({ ...NEW_EXPOSURE, tls: lca, annotations }, withCertManager());
    expect(exposureIngress(STORE, v.choice).metadata.annotations).toEqual({ 'cert-manager.io/cluster-issuer': 'letsencrypt-http' });
    expect(v.warnings).toEqual([expect.stringMatching(/cert-manager\.io\/cluster-issuer.*letsencrypt-http.*wins/)]);
    expect(exposureView({ ...NEW_EXPOSURE, tls: lca }, withCertManager()).warnings).toEqual([]);
  });

  it('warns that an Ingress naming two issuers gets no certificate at all', () => {
    const annotations = [{ key: 'cert-manager.io/issuer', value: 'storage-selfsigned' }];
    const v = exposureView({ ...NEW_EXPOSURE, tls: lca, annotations }, withCertManager());
    expect(exposureIngress(STORE, v.choice).metadata.annotations).toEqual({ 'cert-manager.io/cluster-issuer': 'lab-ca', 'cert-manager.io/issuer': 'storage-selfsigned' });
    expect(v.warnings).toEqual([expect.stringMatching(/two issuers.*cert-manager issues nothing/)]);
  });
});

describe('extra annotations', () => {
  const rows = (...kv: [string, string][]) => kv.map(([key, value]) => ({ key, value }));
  const view = (annotations: { key: string; value: string }[]) => exposureView({ ...NEW_EXPOSURE, annotations }, onK4all());

  it('start empty', () => {
    expect(NEW_EXPOSURE.annotations).toEqual([]);
    expect(view([]).choice.annotations).toEqual({});
  });

  it('go on the Ingress Expose creates, so the preview shows the final Ingress', () => {
    const { choice } = view(rows(['traefik.ingress.kubernetes.io/router.middlewares', 'rook-ceph-limits@kubernetescrd'], ['team.example.org/owner', 'storage']));
    expect(exposureIngress(STORE, choice).metadata.annotations).toEqual({
      'traefik.ingress.kubernetes.io/router.middlewares': 'rook-ceph-limits@kubernetescrd',
      'team.example.org/owner': 'storage',
    });
  });

  it('skip empty rows and keep an empty value', () => {
    expect(view(rows(['', ''], ['team.example.org/owner', ''], [' ', ' '])).choice.annotations).toEqual({ 'team.example.org/owner': '' });
    expect(view(rows(['', ''])).problems).toEqual({});
  });

  it('refuse a key that is not a Kubernetes annotation key, or listed twice, and say why', () => {
    const p = view(rows(['team.example.org/owner', 'a'], ['Bad Key', 'b'], ['team.example.org/owner', 'c'], ['', 'd'], ['-x.example.org/y', 'e'])).problems.annotations;
    expect(p?.[0]).toBeUndefined();
    expect(p?.[1]).toMatch(/letters, digits/i);
    expect(p?.[2]).toMatch(/twice/i);
    expect(p?.[3]).toMatch(/key/i);
    expect(p?.[4]).toMatch(/prefix/i);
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
        tls: { mode: 'controller' },
        virtualHost: false,
      },
    ]);
  });

  it('finds none for a store without one', () => {
    expect(storeExposures(STORE, [...K4ALL_INGRESSES, OTHER_STORE_INGRESS])).toEqual([]);
  });

  it("does not count an Ingress owned by an earlier store of the same name as Cairn's", () => {
    const stale = { ...CAIRN_INGRESS, metadata: { ...CAIRN_INGRESS.metadata, ownerReferences: [{ ...CAIRN_INGRESS.metadata.ownerReferences![0], uid: 'gone' }] } };
    expect(storeExposures(STORE, [stale]).map(x => x.kind)).toEqual(['handMade']);
  });

  it("lists every Ingress of the store's namespace that routes to its Service: Cairn's, made by hand, shared", () => {
    const xs = storeExposures(STORE, [SHARED_INGRESS, ...K4ALL_INGRESSES, HAND_MADE_INGRESS, ...inNs]);
    expect(xs.map(x => [x.ingress.metadata.name, x.kind])).toEqual([
      ['s3-test-store', 'cairn'],
      ['s3-public', 'handMade'],
      ['storage-tools', 'shared'],
    ]);
  });

  it('gives each one the host and the Exposed endpoints of the paths to the store, whatever the backend port', () => {
    const [, handMade, shared] = storeExposures(STORE, [CAIRN_INGRESS, HAND_MADE_INGRESS, SHARED_INGRESS]);
    expect(handMade).toMatchObject({ host: 's3.example.org', className: 'traefik', endpoints: ['http://s3.example.org', 'https://s3.example.org'] });
    expect(shared).toMatchObject({ host: 'tools.example.org', endpoints: ['http://tools.example.org/s3', 'https://tools.example.org/s3'] });
  });

  it('counts a default backend: to the store it is an Exposure, to another Service it makes the Ingress shared', () => {
    const svc = (name: string) => ({ service: { name, port: { name: 'http' } } });
    const catchAll = { ...HAND_MADE_INGRESS, spec: { ingressClassName: 'traefik', defaultBackend: svc('rook-ceph-rgw-test-store') } };
    expect(storeExposures(STORE, [catchAll])).toMatchObject([{ kind: 'handMade', host: '', endpoints: ['http://192.0.2.10', 'https://192.0.2.10'] }]);
    const fallback = { ...HAND_MADE_INGRESS, spec: { ...HAND_MADE_INGRESS.spec, defaultBackend: svc('rook-ceph-mgr-dashboard') } };
    expect(storeExposures(STORE, [fallback]).map(x => x.kind)).toEqual(['shared']);
  });

  it("is read-only once Cairn's Ingress also routes to another Service: Cairn never breaks a shared Ingress", () => {
    const edited = { ...CAIRN_INGRESS, spec: { ...CAIRN_INGRESS.spec, rules: [...CAIRN_INGRESS.spec.rules, ...SHARED_INGRESS.spec.rules] } };
    expect(storeExposures(STORE, [edited]).map(x => x.kind)).toEqual(['shared']);
  });

  it("reads the TLS back: the issuer of cert-manager's annotation, a Secret made elsewhere, or the controller's certificate", () => {
    const tlsOf = (ing: Obj) => storeExposures(STORE, [ing])[0].tls;
    expect(tlsOf(HAND_MADE_INGRESS)).toEqual({ mode: 'issuer', issuer: { kind: 'ClusterIssuer', name: 'lab-ca' } });
    const withIssuer = { ...HAND_MADE_INGRESS, metadata: { ...HAND_MADE_INGRESS.metadata, annotations: { 'cert-manager.io/issuer': 'storage-selfsigned' } } };
    expect(tlsOf(withIssuer)).toEqual({ mode: 'issuer', issuer: { kind: 'Issuer', name: 'storage-selfsigned' } });
    const ownSecret = { ...HAND_MADE_INGRESS, metadata: { ...HAND_MADE_INGRESS.metadata, annotations: { 'team.example.org/owner': 'storage' } } };
    expect(tlsOf(ownSecret)).toEqual({ mode: 'secret', secretName: 's3-public-tls' });
    const otherHost = { ...ownSecret, spec: { ...ownSecret.spec, tls: [{ hosts: ['tools.example.org'], secretName: 'tools-tls' }] } };
    expect(tlsOf(otherHost)).toEqual({ mode: 'controller' });
    expect(tlsOf(CAIRN_INGRESS)).toEqual({ mode: 'controller' });
  });

  it('ignores an Ingress in another namespace', () => {
    expect(storeExposures(STORE, [{ ...CAIRN_INGRESS, metadata: { ...CAIRN_INGRESS.metadata, namespace: 'apps' } }])).toEqual([]);
  });
});

describe('changing an Exposure', () => {
  const exposureOf = (ing: Obj): Exposure => storeExposures(STORE, [ing])[0];
  /* Cairn's Exposure after someone added a Traefik middleware to it with kubectl. */
  const MIDDLEWARE = 'traefik.ingress.kubernetes.io/router.middlewares';
  const annotated: Obj = { ...CAIRN_INGRESS, metadata: { ...CAIRN_INGRESS.metadata, annotations: { [MIDDLEWARE]: 'rook-ceph-limits@kubernetescrd' } } };
  /* The patch Change sends: what applyChange computes from the Ingress before and after (the dialog passes the Ingress as `changing`). */
  const patchOf = (x: Exposure, f: ExposureForm, ctx = onK4all()) =>
    updatePatch(x.ingress, exposureUpdate(x, exposureView(f, { ...ctx, changing: x.ingress }).choice));
  const ruleTo = (host: string, port: Record<string, unknown>) => ({
    host,
    http: { paths: [{ backend: { service: { name: 'rook-ceph-rgw-test-store', port } }, path: '/', pathType: 'Prefix' }] },
  });

  it('starts from the Exposure: its class, its host, its TLS and its annotations', () => {
    expect(changeForm(exposureOf(CAIRN_INGRESS))).toEqual({
      className: null,
      host: 's3-test-store.192.0.2.10.nip.io',
      annotations: [],
      tls: { mode: 'controller' },
      virtualHost: false,
    });
    expect(exposureView(changeForm(exposureOf(CAIRN_INGRESS)), offK4all({ changing: CAIRN_INGRESS })).choice.className).toBe('traefik');
    expect(changeForm(exposureOf(CAIRN_INGRESS), 's3-test-store.192.0.2.20.nip.io').host).toBe('s3-test-store.192.0.2.20.nip.io');
  });

  it("shows the issuer annotation as the TLS choice, not among the annotations: it is Cairn's", () => {
    const f = changeForm(exposureOf(HAND_MADE_INGRESS));
    expect(f.tls).toEqual({ mode: 'issuer', issuer: { kind: 'ClusterIssuer', name: 'lab-ca' } });
    expect(f.annotations).toEqual([{ key: 'team.example.org/owner', value: 'storage' }]);
  });

  it('does not warn that the Exposure being changed uses its own host', () => {
    const x = exposureOf(CAIRN_INGRESS);
    const all = [...K4ALL_INGRESSES, CAIRN_INGRESS];
    expect(exposureView(changeForm(x), onK4all({ allIngresses: all, changing: CAIRN_INGRESS })).warnings).toEqual([]);
    expect(exposureView(changeForm(x), onK4all({ allIngresses: all })).warnings).toEqual([expect.stringContaining('rook-ceph/s3-test-store')]);
  });

  it("does not call the certificate the controller's own when the Ingress has a TLS section", () => {
    const x = exposureOf(HAND_MADE_INGRESS);
    expect(exposureView(changeForm(x), onK4all({ changing: x.ingress })).notes).toEqual([]);
    expect(exposureView(changeForm(exposureOf(CAIRN_INGRESS)), onK4all({ changing: CAIRN_INGRESS })).notes).toHaveLength(1);
  });

  it('changes nothing when nothing was edited', () => {
    expect(patchOf(exposureOf(annotated), changeForm(exposureOf(annotated)))).toEqual([]);
    expect(patchOf(exposureOf(HAND_MADE_INGRESS), changeForm(exposureOf(HAND_MADE_INGRESS)))).toEqual([]);
  });

  it('patches the host with a test, and keeps the annotations added by hand', () => {
    const x = exposureOf(annotated);
    expect(patchOf(x, { ...changeForm(x), host: 's3.example.org' })).toEqual([
      { op: 'test', path: '/spec/rules', value: [ruleTo('s3-test-store.192.0.2.10.nip.io', { name: 'http' })] },
      { op: 'replace', path: '/spec/rules', value: [ruleTo('s3.example.org', { name: 'http' })] },
    ]);
  });

  it("keeps the Exposure's class among the choices when the cluster does not list it", () => {
    const v = exposureView(changeForm(exposureOf(CAIRN_INGRESS)), offK4all({ changing: CAIRN_INGRESS }));
    expect(v.classes.map(c => c.name)).toEqual(['nginx', 'traefik']);
    expect(v.choice.className).toBe('traefik');
    expect(v.problems).toEqual({});
  });

  it('leaves an Ingress without a class without one, unless the user picks one', () => {
    const classless = { ...HAND_MADE_INGRESS, spec: { tls: HAND_MADE_INGRESS.spec.tls, rules: HAND_MADE_INGRESS.spec.rules } };
    const x = exposureOf(classless);
    const v = exposureView(changeForm(x), onK4all({ classes: null, changing: classless }));
    expect(v.problems).toEqual({});
    expect(v.choice.className).toBe('');
    expect(patchOf(x, changeForm(x))).toEqual([]);
    expect(patchOf(x, { ...changeForm(x), host: 's3.example.net' }).map(o => o.path)).not.toContain('/spec/ingressClassName');
    expect(patchOf(x, { ...changeForm(x), className: 'traefik' })).toEqual([{ op: 'add', path: '/spec/ingressClassName', value: 'traefik' }]);
  });

  it('patches the class alone when only the class changes', () => {
    const x = exposureOf(CAIRN_INGRESS);
    expect(patchOf(x, { ...changeForm(x), className: 'nginx' })).toEqual([
      { op: 'test', path: '/spec/ingressClassName', value: 'traefik' },
      { op: 'replace', path: '/spec/ingressClassName', value: 'nginx' },
    ]);
  });

  it('moves the host of a TLS section and of a wildcard rule with it, and keeps the backend port', () => {
    const wildcard = { ...HAND_MADE_INGRESS, spec: { ...HAND_MADE_INGRESS.spec, rules: [...HAND_MADE_INGRESS.spec.rules, ruleTo('*.s3.example.org', { number: 80 })] } };
    const x = exposureOf(wildcard);
    const after = exposureUpdate(x, exposureView({ ...changeForm(x), host: 's3.example.net' }, offK4all()).choice);
    expect(after.spec.rules).toEqual([ruleTo('s3.example.net', { number: 80 }), ruleTo('*.s3.example.net', { number: 80 })]);
    expect(after.spec.tls).toEqual([{ hosts: ['s3.example.net'], secretName: 's3-public-tls' }]);
    expect(after.metadata.annotations).toEqual(HAND_MADE_INGRESS.metadata.annotations);
  });

  it("patches only the annotations the user edited: the user's value wins, a removed row is removed, the issuer stays", () => {
    const x = exposureOf({ ...HAND_MADE_INGRESS, metadata: { ...HAND_MADE_INGRESS.metadata, annotations: { ...HAND_MADE_INGRESS.metadata.annotations, 'team.example.org/cost': 'a' } } });
    const f = {
      ...changeForm(x),
      annotations: [
        { key: 'team.example.org/owner', value: 'platform' },
        { key: MIDDLEWARE, value: 'rook-ceph-limits@kubernetescrd' },
      ],
    };
    expect(patchOf(x, f, offK4all())).toEqual([
      { op: 'test', path: '/metadata/annotations/team.example.org~1owner', value: 'storage' },
      { op: 'replace', path: '/metadata/annotations/team.example.org~1owner', value: 'platform' },
      { op: 'test', path: '/metadata/annotations/team.example.org~1cost', value: 'a' },
      { op: 'remove', path: '/metadata/annotations/team.example.org~1cost' },
      { op: 'add', path: '/metadata/annotations/traefik.ingress.kubernetes.io~1router.middlewares', value: 'rook-ceph-limits@kubernetescrd' },
    ]);
  });

  it('gives an Ingress without annotations the ones listed', () => {
    const x = exposureOf(CAIRN_INGRESS);
    expect(patchOf(x, { ...changeForm(x), annotations: [{ key: 'team.example.org/owner', value: 'storage' }] })).toEqual([
      { op: 'add', path: '/metadata/annotations', value: { 'team.example.org/owner': 'storage' } },
    ]);
  });
});

describe('changing the TLS of an Exposure', () => {
  const exposureOf = (ing: Obj): Exposure => storeExposures(STORE, [ing])[0];
  const patchOf = (x: Exposure, f: ExposureForm, ctx = withCertManager()) =>
    updatePatch(x.ingress, exposureUpdate(x, exposureView(f, { ...ctx, changing: x.ingress }).choice));
  const lca = { mode: 'issuer', issuer: { kind: 'ClusterIssuer', name: 'lab-ca' } } as const;
  /* An Ingress made by hand whose certificate comes from a Secret made elsewhere: no issuer annotation. */
  const OWN_SECRET = { ...HAND_MADE_INGRESS, metadata: { ...HAND_MADE_INGRESS.metadata, annotations: { 'team.example.org/owner': 'storage' } } };

  it("gives Cairn's Exposure an issuer: the annotation and a TLS section with the Secret s3-<store>-tls", () => {
    const x = exposureOf(CAIRN_INGRESS);
    expect(patchOf(x, { ...changeForm(x), tls: lca })).toEqual([
      { op: 'add', path: '/metadata/annotations', value: { 'cert-manager.io/cluster-issuer': 'lab-ca' } },
      { op: 'add', path: '/spec/tls', value: [{ hosts: ['s3-test-store.192.0.2.10.nip.io'], secretName: 's3-test-store-tls' }] },
    ]);
  });

  it("goes back to the controller's certificate: the issuer annotation and the TLS section go, the other annotations stay", () => {
    const x = exposureOf(HAND_MADE_INGRESS);
    expect(patchOf(x, { ...changeForm(x), tls: { mode: 'controller' } })).toEqual([
      { op: 'test', path: '/metadata/annotations/cert-manager.io~1cluster-issuer', value: 'lab-ca' },
      { op: 'remove', path: '/metadata/annotations/cert-manager.io~1cluster-issuer' },
      { op: 'test', path: '/spec/tls', value: [{ hosts: ['s3.example.org'], secretName: 's3-public-tls' }] },
      { op: 'remove', path: '/spec/tls' },
    ]);
  });

  it("takes the issuer off an Ingress applied with kubectl key by key, leaving kubectl's copy alone", () => {
    const LAST_APPLIED = 'kubectl.kubernetes.io/last-applied-configuration';
    const applied = { ...HAND_MADE_INGRESS, metadata: { ...HAND_MADE_INGRESS.metadata, annotations: { [LAST_APPLIED]: '{}', 'cert-manager.io/cluster-issuer': 'lab-ca' } } };
    const x = exposureOf(applied);
    expect(changeForm(x).annotations).toEqual([]);
    expect(patchOf(x, { ...changeForm(x), tls: { mode: 'controller' } }).map(o => [o.op, o.path])).toEqual([
      ['test', '/metadata/annotations/cert-manager.io~1cluster-issuer'],
      ['remove', '/metadata/annotations/cert-manager.io~1cluster-issuer'],
      ['test', '/spec/tls'],
      ['remove', '/spec/tls'],
    ]);
  });

  it('keeps the TLS entries of other hosts when it takes the Exposure off TLS', () => {
    const both = { ...HAND_MADE_INGRESS, spec: { ...HAND_MADE_INGRESS.spec, tls: [{ hosts: ['s3.example.org', 'tools.example.org'], secretName: 's3-public-tls' }] } };
    const x = exposureOf(both);
    const after = exposureUpdate(x, exposureView({ ...changeForm(x), tls: { mode: 'controller' } }, withCertManager({ changing: both })).choice);
    expect(after.spec.tls).toEqual([{ hosts: ['tools.example.org'], secretName: 's3-public-tls' }]);
  });

  it('moves from a ClusterIssuer to an Issuer by swapping the annotation, keeping the TLS section', () => {
    const x = exposureOf(HAND_MADE_INGRESS);
    expect(patchOf(x, { ...changeForm(x), tls: { mode: 'issuer', issuer: { kind: 'Issuer', name: 'storage-selfsigned' } } })).toEqual([
      { op: 'test', path: '/metadata/annotations/cert-manager.io~1cluster-issuer', value: 'lab-ca' },
      { op: 'remove', path: '/metadata/annotations/cert-manager.io~1cluster-issuer' },
      { op: 'add', path: '/metadata/annotations/cert-manager.io~1issuer', value: 'storage-selfsigned' },
    ]);
  });

  it("hands a Secret made elsewhere to an issuer: the annotation only, the TLS section keeps its Secret", () => {
    const x = exposureOf(OWN_SECRET);
    expect(patchOf(x, { ...changeForm(x), tls: lca })).toEqual([{ op: 'add', path: '/metadata/annotations/cert-manager.io~1cluster-issuer', value: 'lab-ca' }]);
  });

  it('changes nothing when the TLS was not edited, whatever it is and whatever the cluster offers', () => {
    for (const ing of [HAND_MADE_INGRESS, OWN_SECRET, CAIRN_INGRESS]) {
      const x = exposureOf(ing);
      for (const ctx of [withCertManager(), withCertManager({ clusterIssuers: 'denied', issuers: 'denied' }), onK4all({ clusterIssuers: 'missing', issuers: 'missing' }), onK4all()])
        expect(patchOf(x, changeForm(x), ctx)).toEqual([]);
    }
  });

  it('moves only the hosts of the rules and of the TLS section on a host change: the Secret keeps its name', () => {
    const x = exposureOf(HAND_MADE_INGRESS);
    expect(patchOf(x, { ...changeForm(x), host: 's3.example.net' }).map(o => [o.op, o.path])).toEqual([
      ['test', '/spec/tls'],
      ['replace', '/spec/tls'],
      ['test', '/spec/rules'],
      ['replace', '/spec/rules'],
    ]);
  });

  it("keeps the Exposure's own TLS among the choices when the cluster does not offer it", () => {
    const tlsKeys = (ing: Obj, ctx: ExposureContext) => exposureView(changeForm(exposureOf(ing)), { ...ctx, changing: ing }).tls.map(o => [o.label, o.detail]);
    expect(tlsKeys(HAND_MADE_INGRESS, onK4all({ clusterIssuers: 'missing', issuers: 'missing' }))).toEqual([
      ["Controller's certificate", null],
      ['ClusterIssuer lab-ca', null],
    ]);
    const broken = { ...HAND_MADE_INGRESS, metadata: { ...HAND_MADE_INGRESS.metadata, annotations: { 'cert-manager.io/cluster-issuer': 'broken-ca' } } };
    expect(tlsKeys(broken, withCertManager()).pop()).toEqual(['ClusterIssuer broken-ca', 'not Ready']);
    const gone = { ...HAND_MADE_INGRESS, metadata: { ...HAND_MADE_INGRESS.metadata, annotations: { 'cert-manager.io/cluster-issuer': 'gone-ca' } } };
    expect(tlsKeys(gone, withCertManager()).pop()).toEqual(['ClusterIssuer gone-ca', 'not found']);
    expect(tlsKeys(OWN_SECRET, withCertManager()).pop()).toEqual(['The Secret s3-public-tls', 'not from cert-manager']);
  });

  it("lets a listed issuer annotation win over the Exposure's TLS choice", () => {
    const x = exposureOf(HAND_MADE_INGRESS);
    const f = { ...changeForm(x), annotations: [...(changeForm(x).annotations ?? []), { key: 'cert-manager.io/cluster-issuer', value: 'letsencrypt-http' }] };
    expect(patchOf(x, f)).toEqual([
      { op: 'test', path: '/metadata/annotations/cert-manager.io~1cluster-issuer', value: 'lab-ca' },
      { op: 'replace', path: '/metadata/annotations/cert-manager.io~1cluster-issuer', value: 'letsencrypt-http' },
    ]);
  });
});

describe("the state of an Exposure's certificate", () => {
  /* Cairn's Exposure with the ClusterIssuer lab-ca, as Expose creates it. */
  const withIssuer = storeExposures(STORE, [
    exposureIngress(STORE, exposureView({ ...NEW_EXPOSURE, tls: { mode: 'issuer', issuer: { kind: 'ClusterIssuer', name: 'lab-ca' } } }, withCertManager()).choice),
  ])[0];

  it("is ready, with its end of validity, once cert-manager's Certificate named after the TLS Secret is Ready", () => {
    expect(certificateState(withIssuer, [CERT_READY])).toEqual({ state: 'ready', certificate: 's3-test-store-tls', notAfter: '2027-02-18T00:49:21Z' });
  });

  it("is waiting, with cert-manager's reason, while it issues", () => {
    expect(certificateState(withIssuer, [CERT_WAITING])).toEqual({
      state: 'waiting',
      certificate: 's3-test-store-tls',
      reason: 'Issuing certificate as Secret does not exist',
      failed: false,
    });
  });

  it("is waiting, with the failure, after an issuance failed (cert-manager retries)", () => {
    expect(certificateState(withIssuer, [CERT_FAILED])).toMatchObject({ state: 'waiting', failed: true, reason: expect.stringMatching(/order is in "invalid" state/) });
  });

  it('is waiting while cert-manager has not made the Certificate, and counts only the Exposure namespace', () => {
    const elsewhere = { ...CERT_READY, metadata: { ...CERT_READY.metadata, namespace: 'apps' } };
    expect(certificateState(withIssuer, [elsewhere])).toMatchObject({ state: 'waiting', reason: expect.stringMatching(/has not made the Certificate s3-test-store-tls yet/) });
  });

  it('says why it is unknown, or why nothing issues it', () => {
    expect(certificateState(withIssuer, 'denied')).toEqual({ state: 'unknown', reason: expect.stringMatching(/role does not allow/) });
    expect(certificateState(withIssuer, null)).toEqual({ state: 'unknown', reason: expect.stringMatching(/reading/i) });
    expect(certificateState(withIssuer, 'missing')).toMatchObject({ state: 'waiting', failed: true, reason: expect.stringMatching(/cert-manager is not installed/) });
    const noSection = storeExposures(STORE, [{ ...withIssuer.ingress, spec: { ...withIssuer.ingress.spec, tls: undefined } }])[0];
    expect(certificateState(noSection, [CERT_READY])).toMatchObject({ state: 'waiting', failed: true, reason: expect.stringMatching(/No TLS section names/) });
  });

  it("is none with the controller's certificate or a Secret made elsewhere", () => {
    const [cairn, handMade] = storeExposures(STORE, [CAIRN_INGRESS, { ...HAND_MADE_INGRESS, metadata: { ...HAND_MADE_INGRESS.metadata, annotations: {} } }]);
    expect(certificateState(cairn, [CERT_READY])).toBeNull();
    expect(certificateState(handMade, [CERT_READY])).toBeNull();
  });
});

describe("a host under an older ingress domain", () => {
  const k4all = k4allIngress({ k4all: true, clusterConfig: CLUSTER_CONFIG, ingresses: K4ALL_INGRESSES });
  /* k4all after the admin chose a domain (k4all-operator#131); the ingress IP is still 192.0.2.10. */
  const chosen = k4allIngress({ k4all: true, clusterConfig: clusterConfigWith({ ip: '192.0.2.10', domain: 'apps.example.com', className: 'traefik' }), ingresses: [] });
  const hosted = (host: string, className = 'traefik') =>
    storeExposures(STORE, [{ ...CAIRN_INGRESS, spec: { ...CAIRN_INGRESS.spec, ingressClassName: className, rules: [{ ...CAIRN_INGRESS.spec.rules[0], host }] } }])[0];

  it("raises a warning when the store's nip.io host is not under k4all's ingress domain, and proposes the host under it", () => {
    const stale = staleHost(hosted('s3-test-store.192.0.2.9.nip.io'), 'test-store', k4all);
    expect(stale?.host).toBe('s3-test-store.192.0.2.10.nip.io');
    expect(stale?.text).toMatch(/under 192\.0\.2\.9\.nip\.io, but k4all's ingress domain is now 192\.0\.2\.10\.nip\.io/);
    expect(stale?.text).toMatch(/does not change it on its own/);
  });

  it('compares the host with the domain, not with an IP: a domain the admin chose makes the nip.io host stale, though the IP is the same', () => {
    const stale = staleHost(hosted('s3-test-store.192.0.2.10.nip.io'), 'test-store', chosen);
    expect(stale?.host).toBe('s3-test-store.apps.example.com');
    expect(stale?.text).toMatch(/k4all's ingress domain is now apps\.example\.com/);
    expect(staleHost(hosted('s3-test-store.apps.example.com'), 'test-store', chosen)).toBeNull();
  });

  it('reads the domain from the dashboard host with an older operator', () => {
    expect(staleHost(hosted('s3-test-store.192.0.2.9.nip.io'), 'test-store', k4allIngress({ k4all: true, ingresses: K4ALL_INGRESSES }))?.host).toBe(
      's3-test-store.192.0.2.10.nip.io'
    );
  });

  it('proposes the host under the domain whatever the class', () => {
    expect(staleHost(hosted('s3-test-store.192.0.2.9.nip.io', 'nginx'), 'test-store', k4all)?.host).toBe('s3-test-store.192.0.2.10.nip.io');
  });

  it("is quiet when the host is under k4all's ingress domain, when the domain is unknown or off k4all", () => {
    expect(staleHost(hosted('s3-test-store.192.0.2.10.nip.io'), 'test-store', k4all)).toBeNull();
    expect(staleHost(hosted('s3-test-store.192.0.2.9.nip.io'), 'test-store', k4allIngress({ k4all: true, ingresses: [] }))).toBeNull();
    expect(staleHost(hosted('s3-test-store.192.0.2.9.nip.io'), 'test-store', k4allIngress({ k4all: false, ingresses: [] }))).toBeNull();
  });

  it("looks only at the hosts Cairn proposed under an earlier domain of k4all's, s3-<store>.<IPv4>.nip.io: any other is a name of the admin's own", () => {
    for (const h of [
      's3.example.org',
      's3-test-store.example.com',
      'tools.192.0.2.9.nip.io',
      's3-other.192.0.2.9.nip.io',
      's3-test-store.192.0.2.999.nip.io',
      's3-test-store.lab.192.0.2.9.nip.io',
    ])
      for (const ctx of [k4all, chosen]) expect(staleHost(hosted(h), 'test-store', ctx)).toBeNull();
  });

  it('"Update host" opens Change with the host under the domain, and Change moves only the host', () => {
    const x = hosted('s3-test-store.192.0.2.9.nip.io');
    const f = changeForm(x, staleHost(x, 'test-store', k4all)?.host);
    const after = exposureUpdate(x, exposureView(f, onK4all({ changing: x.ingress })).choice);
    expect(updatePatch(x.ingress, after).map(o => [o.op, o.path])).toEqual([
      ['test', '/spec/rules'],
      ['replace', '/spec/rules'],
    ]);
    expect(after.spec.rules[0].host).toBe('s3-test-store.192.0.2.10.nip.io');
  });
});

describe("the Ingress a store owns: the band offers Expose only without one", () => {
  it('is found by the owner reference, whatever it routes to now: only to the store, to other Services too, or no longer to the store', () => {
    const shared = { ...CAIRN_INGRESS, spec: { ...CAIRN_INGRESS.spec, rules: [...CAIRN_INGRESS.spec.rules, ...SHARED_INGRESS.spec.rules] } };
    const elsewhere = { ...CAIRN_INGRESS, spec: { ...CAIRN_INGRESS.spec, rules: OTHER_STORE_INGRESS.spec.rules } };
    for (const ing of [CAIRN_INGRESS, shared, elsewhere]) expect(ownedIngress(STORE, [HAND_MADE_INGRESS, ing])).toBe(ing);
    expect(storeExposures(STORE, [shared]).map(x => x.kind)).toEqual(['shared']);
  });

  it('is none for Ingresses made by hand, one an earlier store of that name owned, or one in another namespace', () => {
    const stale = { ...CAIRN_INGRESS, metadata: { ...CAIRN_INGRESS.metadata, ownerReferences: [{ ...CAIRN_INGRESS.metadata.ownerReferences![0], uid: 'gone' }] } };
    const apps = { ...CAIRN_INGRESS, metadata: { ...CAIRN_INGRESS.metadata, namespace: 'apps' } };
    expect(ownedIngress(STORE, [HAND_MADE_INGRESS, SHARED_INGRESS, stale, apps, OTHER_STORE_INGRESS])).toBeNull();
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

describe('what Change and Remove mean, for the change preview', () => {
  const [cairn, handMade] = storeExposures(STORE, [CAIRN_INGRESS, HAND_MADE_INGRESS]);
  const changed = (x: Exposure, f: Partial<ExposureForm>) =>
    changeConsequences(x, exposureView({ ...changeForm(x), ...f }, offK4all({ classes: K4ALL_CLASSES, changing: x.ingress })).choice).join('\n');

  it('says which Exposed endpoints a host change gives and takes away', () => {
    const lines = changed(cairn, { host: 's3.example.org' });
    expect(lines).toContain('http://s3.example.org and https://s3.example.org');
    expect(lines).toMatch(/clients .*s3-test-store\.192\.0\.2\.10\.nip\.io/i);
  });

  it('says which controller serves it after a class change', () => {
    expect(changed(cairn, { className: 'nginx' })).toMatch(/class nginx .* instead of traefik/);
    expect(changed(cairn, { className: 'nginx' })).not.toMatch(/instead of http/);
  });

  it('says that the TLS section follows the host, that cert-manager issues a new certificate, and that an Ingress made by hand keeps everything else', () => {
    const lines = changed(handMade, { host: 's3.example.net' });
    expect(lines).toMatch(/TLS section .*s3\.example\.net/);
    expect(lines).toMatch(/cert-manager issues a new certificate for s3\.example\.net from the ClusterIssuer lab-ca into the Secret s3-public-tls/);
    expect(lines).toMatch(/until it is ready, https:\/\/s3\.example\.net has no valid certificate/i);
    expect(lines).toMatch(/made by hand/i);
    expect(changed(cairn, { host: 's3.example.net' })).not.toMatch(/TLS section|cert-manager/);
    const ownSecret = storeExposures(STORE, [{ ...HAND_MADE_INGRESS, metadata: { ...HAND_MADE_INGRESS.metadata, annotations: {} } }])[0];
    expect(changed(ownSecret, { host: 's3.example.net' })).toMatch(/certificate in the Secret s3-public-tls must cover it/);
    expect(changed(ownSecret, { host: 's3.example.net' })).not.toMatch(/cert-manager issues/);
  });

  it('says what a TLS change does: cert-manager issues a certificate, or https:// goes back to the controller and the Secret stays', () => {
    const on = changed(cairn, { tls: { mode: 'issuer', issuer: { kind: 'ClusterIssuer', name: 'lab-ca' } } });
    expect(on).toMatch(/cert-manager issues a certificate for s3-test-store\.192\.0\.2\.10\.nip\.io from the ClusterIssuer lab-ca into the Secret s3-test-store-tls/);
    expect(on).toMatch(/Cairn adds no redirect/);
    const swap = changed(handMade, { tls: { mode: 'issuer', issuer: { kind: 'Issuer', name: 'storage-selfsigned' } } });
    expect(swap).toMatch(/new certificate .*from the Issuer storage-selfsigned .*instead of the ClusterIssuer lab-ca/);
    const off = changed(handMade, { tls: { mode: 'controller' } });
    expect(off).toMatch(/controller's own certificate/);
    expect(off).toMatch(/Secret s3-public-tls stays/);
    expect(off).toMatch(/cert-manager deletes the Certificate it made/);
    expect(changed(handMade, {})).not.toMatch(/cert-manager|https:\/\//);
  });

  it('says Remove takes the Exposed endpoints away, keeps the store and its Cluster endpoint, and leaves the TLS Secret', () => {
    const cairnLines = removeConsequences(STORE, cairn).join('\n');
    expect(cairnLines).toContain('http://s3-test-store.192.0.2.10.nip.io and https://s3-test-store.192.0.2.10.nip.io');
    expect(cairnLines).toContain('Cluster endpoint http://rook-ceph-rgw-test-store.rook-ceph.svc:80');
    expect(cairnLines).toMatch(/Expose .* again/);
    expect(cairnLines).not.toMatch(/Secret/);
    expect(removeConsequences(STORE, handMade).join('\n')).toMatch(/Secret s3-public-tls stays/);
  });

  it("says Remove of an Exposure with an issuer takes cert-manager's Certificate with it, and the Secret stays", () => {
    const lines = removeConsequences(STORE, handMade).join('\n');
    expect(lines).toMatch(/Certificate s3-public-tls goes with the Ingress/);
    expect(lines).toMatch(/TLS Secret s3-public-tls stays/);
  });
});

describe('what Expose with an issuer means, for the change preview', () => {
  const lca = { mode: 'issuer', issuer: { kind: 'ClusterIssuer', name: 'lab-ca' } } as const;
  const lines = (f: Partial<ExposureForm>) => exposeConsequences(STORE, exposureView({ ...NEW_EXPOSURE, ...f }, withCertManager()).choice).join('\n');

  it('says cert-manager issues a certificate into s3-<store>-tls, https:// waits on the controller meanwhile, and http:// keeps answering', () => {
    const l = lines({ tls: lca });
    expect(l).toMatch(/cert-manager issues a certificate for s3-test-store\.192\.0\.2\.10\.nip\.io from the ClusterIssuer lab-ca into the Secret s3-test-store-tls/);
    expect(l).toMatch(/until it is ready, https:\/\/ answers with the ingress controller's own certificate/i);
    expect(l).toMatch(/Cairn adds no redirect/);
    expect(l).not.toMatch(/No TLS section/);
  });

  it('says there is no TLS section when only a listed annotation names an issuer', () => {
    const l = lines({ tls: { mode: 'controller' }, annotations: [{ key: 'cert-manager.io/cluster-issuer', value: 'lab-ca' }] });
    expect(l).toMatch(/No TLS section/);
    expect(l).not.toMatch(/cert-manager issues/);
  });

  it('names the issuer the final Ingress has, the one the user listed', () => {
    expect(lines({ tls: lca, annotations: [{ key: 'cert-manager.io/cluster-issuer', value: 'letsencrypt-http' }] })).toMatch(/from the ClusterIssuer letsencrypt-http/);
  });
});

describe('what deleting the store means for its Exposures', () => {
  it("says Cairn's Exposure goes with the store and Ingresses made by hand stay", () => {
    const lines = storeDeleteConsequences(STORE, [OTHER_STORE_INGRESS, ...K4ALL_INGRESSES, SHARED_INGRESS, HAND_MADE_INGRESS, CAIRN_INGRESS]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/Cairn's Exposure s3-test-store goes with the store/);
    expect(lines[1]).toMatch(/made by hand stay/);
    expect(lines[1]).toContain('rook-ceph/s3-public, rook-ceph/storage-tools');
    expect(lines.join('\n')).not.toContain('s3-other');
  });

  it('goes by the owner reference: what the store owns goes with it, even when shared', () => {
    const edited = { ...CAIRN_INGRESS, spec: { ...CAIRN_INGRESS.spec, rules: [...CAIRN_INGRESS.spec.rules, ...SHARED_INGRESS.spec.rules] } };
    expect(storeDeleteConsequences(STORE, [edited])).toEqual([expect.stringMatching(/s3-test-store goes with the store/)]);
  });

  it('has nothing to say without Exposures, and says what it cannot know when Ingresses could not be read', () => {
    expect(storeDeleteConsequences(STORE, K4ALL_INGRESSES)).toEqual([]);
    expect(storeDeleteConsequences(STORE, null)).toEqual([expect.stringMatching(/could not read the Ingresses of rook-ceph/i)]);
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

  it('cannot while the Ingresses of its namespace cannot be read: Cairn cannot tell whether s3-<store> is taken', () => {
    expect(exposeOnCreateBlocker(NEW_STORE, null)).toMatch(/could not read the Ingresses of rook-ceph.*s3-test-store/);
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

describe("the store's accepted host names (hosting.dnsNames) for virtual-host style", () => {
  const HOST = 's3-test-store.192.0.2.10.nip.io';
  const names = (o: Obj | null) => o?.spec?.hosting?.dnsNames;

  it("on: lists the host and the Service's in-cluster names", () => {
    expect(names(dnsNamesUpdate(STORE, { add: HOST }))).toEqual(VHOST_NAMES);
  });

  it("on: keeps the user's entries and their order, and adds only what is missing", () => {
    const own = { ...STORE, spec: { ...STORE.spec, hosting: { dnsNames: ['s3.example.org', 'rook-ceph-rgw-test-store'] } } };
    expect(names(dnsNamesUpdate(own, { add: HOST }))).toEqual([
      's3.example.org',
      'rook-ceph-rgw-test-store',
      HOST,
      'rook-ceph-rgw-test-store.rook-ceph',
      'rook-ceph-rgw-test-store.rook-ceph.svc.cluster.local',
    ]);
    expect(dnsNamesUpdate(VHOST_STORE, { add: HOST })).toBeNull();
  });

  it("off: removes the host, and Cairn's in-cluster names only when nothing else is left", () => {
    expect(names(dnsNamesUpdate(VHOST_STORE, { remove: HOST }))).toEqual([...VHOST_NAMES.slice(1), 's3.example.org']);
    const cairnOnly = dnsNamesUpdate({ ...STORE, spec: { ...STORE.spec, hosting: { dnsNames: VHOST_NAMES } } }, { remove: HOST });
    expect(cairnOnly?.spec.hosting).toBeUndefined();
    expect(cairnOnly?.spec).toEqual(STORE.spec);
    expect(dnsNamesUpdate(STORE, { remove: HOST })).toBeNull();
  });

  it('a host change replaces the old host in place', () => {
    expect(names(dnsNamesUpdate(VHOST_STORE, { remove: HOST, add: 's3.example.net' }))).toEqual(['s3.example.net', ...VHOST_NAMES.slice(1), 's3.example.org']);
  });

  it('never touches the advertised endpoint (ADR-0001), on or off', () => {
    const on = dnsNamesUpdate(ADVERTISED_STORE, { add: HOST }) as Obj;
    expect(on.spec.hosting).toEqual({ advertiseEndpoint: ADVERTISED_STORE.spec.hosting.advertiseEndpoint, dnsNames: VHOST_NAMES });
    expect(updatePatch(ADVERTISED_STORE, on)).toEqual([{ op: 'add', path: '/spec/hosting/dnsNames', value: VHOST_NAMES }]);
    const off = dnsNamesUpdate(on, { remove: HOST }) as Obj;
    expect(off.spec.hosting).toEqual(ADVERTISED_STORE.spec.hosting);
    expect(updatePatch(on, off).map(o => o.path)).toEqual(['/spec/hosting/dnsNames', '/spec/hosting/dnsNames']);
  });

  it('is patched as the whole list, with a test of the list read', () => {
    expect(updatePatch(VHOST_STORE, dnsNamesUpdate(VHOST_STORE, { remove: HOST }) as Obj)).toEqual([
      { op: 'test', path: '/spec/hosting/dnsNames', value: VHOST_STORE.spec.hosting.dnsNames },
      { op: 'replace', path: '/spec/hosting/dnsNames', value: [...VHOST_NAMES.slice(1), 's3.example.org'] },
    ]);
    expect(updatePatch(STORE, dnsNamesUpdate(STORE, { add: HOST }) as Obj)).toEqual([{ op: 'add', path: '/spec/hosting', value: { dnsNames: VHOST_NAMES } }]);
  });
});

describe('the virtual-host style option', () => {
  const HOST = 's3-test-store.192.0.2.10.nip.io';
  const lca = { mode: 'issuer', issuer: { kind: 'ClusterIssuer', name: 'lab-ca' } } as const;
  const ruleTo = (host: string, port: Record<string, unknown> = { name: 'http' }) => ({
    host,
    http: { paths: [{ path: '/', pathType: 'Prefix', backend: { service: { name: 'rook-ceph-rgw-test-store', port } } }] },
  });

  it('is off by default in Expose, and stays as the user set it', () => {
    expect(exposureView(NEW_EXPOSURE, onK4all()).choice.virtualHost).toBe(false);
    expect(exposureView({ ...NEW_EXPOSURE, virtualHost: true }, onK4all()).choice.virtualHost).toBe(true);
  });

  it('is read back from an Exposure as a rule for *.<host> to the store', () => {
    const [x] = storeExposures(STORE, [VHOST_INGRESS]);
    expect(x.virtualHost).toBe(true);
    expect(x.host).toBe(HOST);
    expect(x.endpoints).toEqual([`http://${HOST}`, `https://${HOST}`]);
    expect(storeExposures(STORE, [CAIRN_INGRESS])[0].virtualHost).toBe(false);
    const otherWildcard = { ...CAIRN_INGRESS, spec: { ...CAIRN_INGRESS.spec, rules: [...CAIRN_INGRESS.spec.rules, ruleTo('*.s3.example.org')] } };
    expect(storeExposures(STORE, [otherWildcard])[0].virtualHost).toBe(false);
  });

  it('starts Change from the Exposure, and an untouched option keeps it', () => {
    const [x] = storeExposures(STORE, [VHOST_INGRESS]);
    expect(changeForm(x).virtualHost).toBe(true);
    expect(exposureView({ ...changeForm(x), virtualHost: null }, onK4all({ changing: VHOST_INGRESS })).choice.virtualHost).toBe(true);
    expect(exposureView({ ...changeForm(x), virtualHost: null }, onK4all({ changing: CAIRN_INGRESS })).choice.virtualHost).toBe(false);
  });

  it('adds to the Ingress Expose creates a second rule for *.<host> to the same backend', () => {
    const ing = exposureIngress(STORE, exposureView({ ...NEW_EXPOSURE, virtualHost: true }, onK4all()).choice);
    expect(ing.spec.rules).toEqual([ruleTo(HOST), ruleTo(`*.${HOST}`)]);
    expect(ing.spec.tls).toBeUndefined();
  });

  it('lists *.<host> in the TLS entry too, with an issuer', () => {
    const ing = exposureIngress(STORE, exposureView({ ...NEW_EXPOSURE, virtualHost: true, tls: lca }, withCertManager()).choice);
    expect(ing.spec.tls).toEqual([{ hosts: [HOST, `*.${HOST}`], secretName: 's3-test-store-tls' }]);
  });
});

describe('virtual-host style with TLS from an issuer', () => {
  const issuer = (name: string) => ({ mode: 'issuer', issuer: { kind: 'ClusterIssuer', name } } as const);
  const view = (name: string, virtualHost: boolean) => exposureView({ ...NEW_EXPOSURE, host: 's3.example.org', tls: issuer(name), virtualHost }, withCertManager());

  it('refuses an ACME issuer without a DNS-01 solver, and says why: the wildcard certificate needs DNS-01', () => {
    expect(view('letsencrypt-http', true).problems.tls).toMatch(/letsencrypt-http .*DNS-01.*\*\.s3\.example\.org/);
  });

  it('takes an ACME issuer with DNS-01, an issuer that is not ACME, and any issuer without virtual-host style', () => {
    expect(view('letsencrypt-dns', true).problems).toEqual({});
    expect(view('lab-ca', true).problems).toEqual({});
    expect(view('letsencrypt-http', false).problems).toEqual({});
  });
});

describe('turning virtual-host style on and off in Change: the Ingress', () => {
  const HOST = 's3-test-store.192.0.2.10.nip.io';
  const lca = { mode: 'issuer', issuer: { kind: 'ClusterIssuer', name: 'lab-ca' } } as const;
  const exposureOf = (ing: Obj): Exposure => storeExposures(STORE, [ing])[0];
  const updated = (ing: Obj, f: Partial<ExposureForm>) => {
    const x = exposureOf(ing);
    return exposureUpdate(x, exposureView({ ...changeForm(x), ...f }, withCertManager({ changing: ing })).choice);
  };
  const ruleTo = (host: string, port: Record<string, unknown> = { name: 'http' }) => ({
    host,
    http: { paths: [{ backend: { service: { name: 'rook-ceph-rgw-test-store', port } }, path: '/', pathType: 'Prefix' }] },
  });
  /* Cairn's Exposure with virtual-host style and the ClusterIssuer lab-ca. */
  const VHOST_TLS: Obj = {
    ...VHOST_INGRESS,
    metadata: { ...VHOST_INGRESS.metadata, annotations: { 'cert-manager.io/cluster-issuer': 'lab-ca' } },
    spec: { ...VHOST_INGRESS.spec, tls: [{ hosts: [HOST, `*.${HOST}`], secretName: 's3-test-store-tls' }] },
  };

  it('on: adds the rule for *.<host> after the host, as one test and replace of the rules', () => {
    const x = exposureOf(CAIRN_INGRESS);
    expect(updatePatch(CAIRN_INGRESS, updated(CAIRN_INGRESS, { virtualHost: true }))).toEqual([
      { op: 'test', path: '/spec/rules', value: [ruleTo(HOST)] },
      { op: 'replace', path: '/spec/rules', value: [ruleTo(HOST), ruleTo(`*.${HOST}`)] },
    ]);
    expect(x.virtualHost).toBe(false);
  });

  it('on: copies the backend of the host rule on an Ingress made by hand, and adds *.<host> to its TLS entry from the issuer', () => {
    const after = updated(HAND_MADE_INGRESS, { virtualHost: true });
    expect(after.spec.rules).toEqual([ruleTo('s3.example.org', { number: 80 }), ruleTo('*.s3.example.org', { number: 80 })]);
    expect(after.spec.tls).toEqual([{ hosts: ['s3.example.org', '*.s3.example.org'], secretName: 's3-public-tls' }]);
    expect(after.metadata.annotations).toEqual(HAND_MADE_INGRESS.metadata.annotations);
  });

  it("on with an issuer chosen at the same time: one TLS entry with the host and *.<host>", () => {
    expect(updated(CAIRN_INGRESS, { virtualHost: true, tls: lca }).spec.tls).toEqual([{ hosts: [HOST, `*.${HOST}`], secretName: 's3-test-store-tls' }]);
  });

  it('on: leaves a TLS entry whose Secret comes from elsewhere as it is', () => {
    const ownSecret = { ...HAND_MADE_INGRESS, metadata: { ...HAND_MADE_INGRESS.metadata, annotations: {} } };
    expect(updated(ownSecret, { virtualHost: true }).spec.tls).toEqual(HAND_MADE_INGRESS.spec.tls);
  });

  it('off: removes the rule for *.<host>, and *.<host> from the TLS entry', () => {
    expect(updated(VHOST_INGRESS, { virtualHost: false }).spec).toEqual(CAIRN_INGRESS.spec);
    const after = updated(VHOST_TLS, { virtualHost: false });
    expect(after.spec.rules).toEqual([ruleTo(HOST)]);
    expect(after.spec.tls).toEqual([{ hosts: [HOST], secretName: 's3-test-store-tls' }]);
  });

  it('with a host change: the new host and its wildcard, on or off at the same time', () => {
    expect(updated(CAIRN_INGRESS, { virtualHost: true, host: 's3.example.net' }).spec.rules).toEqual([ruleTo('s3.example.net'), ruleTo('*.s3.example.net')]);
    expect(updated(VHOST_TLS, { host: 's3.example.net' }).spec.tls).toEqual([{ hosts: ['s3.example.net', '*.s3.example.net'], secretName: 's3-test-store-tls' }]);
    expect(updated(VHOST_TLS, { virtualHost: false, host: 's3.example.net' }).spec).toMatchObject({
      rules: [ruleTo('s3.example.net')],
      tls: [{ hosts: ['s3.example.net'], secretName: 's3-test-store-tls' }],
    });
  });

  it('changes nothing when the option was not touched', () => {
    for (const ing of [VHOST_INGRESS, VHOST_TLS, CAIRN_INGRESS]) expect(updatePatch(ing, updated(ing, {}))).toEqual([]);
  });

  it("going back to the controller's certificate takes the host and *.<host> out of the TLS section", () => {
    expect(updated(VHOST_TLS, { tls: { mode: 'controller' } }).spec.tls).toBeUndefined();
  });
});

describe('virtual-host style from the store page: the change previews in a row', () => {
  const HOST = 's3-test-store.192.0.2.10.nip.io';
  const exposureOf = (ing: Obj): Exposure => storeExposures(STORE, [ing])[0];
  const choiceOf = (x: Exposure, f: Partial<ExposureForm>) => exposureView({ ...changeForm(x), ...f }, onK4all({ changing: x.ingress })).choice;
  const order = (p: { steps: { target: string; op: string }[] }) => p.steps.map(s => `${s.target} ${s.op}`);
  const names = (o?: Obj) => o?.spec?.hosting?.dnsNames;
  const text = (lines: string[]) => lines.join('\n');
  const cairn = exposureOf(CAIRN_INGRESS);
  const vhost = exposureOf(VHOST_INGRESS);

  it('option on: the store gets the names first, then the Ingress the rule for *.<host>', () => {
    const p = changePlan(STORE, cairn, choiceOf(cairn, { virtualHost: true }), [CAIRN_INGRESS]);
    expect(order(p)).toEqual(['store update', 'ingress update']);
    expect(names(p.steps[0].after)).toEqual(VHOST_NAMES);
    expect(p.steps[0].before).toBe(STORE);
    expect(p.steps[1].after?.spec.rules.map((r: any) => r.host)).toEqual([HOST, `*.${HOST}`]);
  });

  it('option off: the Ingress drops the rule first, then the store loses the host', () => {
    const p = changePlan(VHOST_STORE, vhost, choiceOf(vhost, { virtualHost: false }), [VHOST_INGRESS]);
    expect(order(p)).toEqual(['ingress update', 'store update']);
    expect(p.steps[0].after?.spec.rules.map((r: any) => r.host)).toEqual([HOST]);
    expect(names(p.steps[1].after)).toEqual([...VHOST_NAMES.slice(1), 's3.example.org']);
  });

  it('host change with the option on: the Ingress gets the new host and wildcard first, then the store swaps the hosts', () => {
    const p = changePlan(VHOST_STORE, vhost, choiceOf(vhost, { host: 's3.example.net' }), [VHOST_INGRESS]);
    expect(order(p)).toEqual(['ingress update', 'store update']);
    expect(p.steps[0].after?.spec.rules.map((r: any) => r.host)).toEqual(['s3.example.net', '*.s3.example.net']);
    expect(names(p.steps[1].after)).toEqual(['s3.example.net', ...VHOST_NAMES.slice(1), 's3.example.org']);
    expect(p.steps[1].warning).toMatch(/RGW refuses s3\.example\.net/);
  });

  it('host change with the option on leaves a list that is not set alone: RGW accepts any host there', () => {
    const p = changePlan(STORE, vhost, choiceOf(vhost, { host: 's3.example.net' }), [VHOST_INGRESS]);
    expect(order(p)).toEqual(['ingress update']);
    expect(p.steps[0].after?.spec.rules.map((r: any) => r.host)).toEqual(['s3.example.net', '*.s3.example.net']);
  });

  it('Remove with the option on: the Ingress is deleted first, then the store loses the host', () => {
    const p = removePlan(VHOST_STORE, vhost, [VHOST_INGRESS]);
    expect(order(p)).toEqual(['ingress delete', 'store update']);
    expect(p.steps[0].before).toBe(VHOST_INGRESS);
    expect(names(p.steps[1].after)).toEqual([...VHOST_NAMES.slice(1), 's3.example.org']);
  });

  it('Expose with the option on: the store gets the names first, then the Ingress is created', () => {
    const p = exposePlan(STORE, exposureView({ ...NEW_EXPOSURE, virtualHost: true }, onK4all()).choice, []);
    expect(order(p)).toEqual(['store update', 'ingress create']);
    expect(names(p.steps[0].after)).toEqual(VHOST_NAMES);
  });

  it('is one preview, the Ingress, when the store has nothing to change', () => {
    expect(order(exposePlan(STORE, exposureView(NEW_EXPOSURE, onK4all()).choice, []))).toEqual(['ingress create']);
    expect(order(changePlan(VHOST_STORE, vhost, choiceOf(vhost, { className: 'nginx' }), []))).toEqual(['ingress update']);
    expect(order(removePlan(STORE, cairn, []))).toEqual(['ingress delete']);
    // The names are listed already (Cairn listed them before, or the create-store form put them in the new store).
    expect(order(changePlan(VHOST_STORE, cairn, choiceOf(cairn, { virtualHost: true }), []))).toEqual(['ingress update']);
    const created = dnsNamesUpdate(CREATED_STORE, { add: HOST }) as Obj;
    expect(order(exposePlan(created, exposureView({ ...NEW_EXPOSURE, virtualHost: true }, onK4all()).choice, []))).toEqual(['ingress create']);
  });

  it('has no preview at all when nothing changes', () => {
    expect(changePlan(VHOST_STORE, vhost, choiceOf(vhost, {}), []).steps).toEqual([]);
  });

  it("says in the store's preview that the gateways restart and that RGW refuses hosts not listed afterwards", () => {
    const on = text(changePlan(STORE, cairn, choiceOf(cairn, { virtualHost: true }), []).steps[0].consequences);
    expect(on).toMatch(/restarts the gateways of test-store/);
    expect(on).toMatch(/RGW accepts only these hosts and refuses requests for any other: s3-test-store\.192\.0\.2\.10\.nip\.io, /);
    expect(on).toMatch(/in-cluster names .*rook-ceph-rgw-test-store\.rook-ceph\.svc\.cluster\.local/);
    const off = text(changePlan(VHOST_STORE, vhost, choiceOf(vhost, { virtualHost: false }), []).steps[1].consequences);
    expect(off).toMatch(/restarts the gateways/);
    expect(off).toMatch(/RGW accepts only/);
    const onlyCairn = { ...STORE, spec: { ...STORE.spec, hosting: { dnsNames: VHOST_NAMES } } };
    expect(text(removePlan(onlyCairn, vhost, []).steps[1].consequences)).toMatch(/accepts requests for any host again/);
  });

  it("names the hosts of the store's other Exposures that RGW refuses afterwards", () => {
    const on = text(changePlan(STORE, cairn, choiceOf(cairn, { virtualHost: true }), [CAIRN_INGRESS, HAND_MADE_INGRESS, ...K4ALL_INGRESSES]).steps[0].consequences);
    expect(on).toMatch(/refuses .*s3\.example\.org \(Ingress s3-public\)/);
    expect(on).not.toMatch(/\(Ingress s3-test-store\)/);
  });

  it("says in the Ingress's preview of a host change or Remove that the store's preview follows, and the gateways restart", () => {
    for (const p of [changePlan(VHOST_STORE, vhost, choiceOf(vhost, { host: 's3.example.net' }), []), removePlan(VHOST_STORE, vhost, [])]) {
      const lines = text(p.steps[0].consequences);
      expect(lines).toMatch(/restarts the gateways/);
      expect(lines).toMatch(/RGW refuses hosts not listed/);
    }
  });

  it('says what the wildcard rule does', () => {
    expect(text(changePlan(STORE, cairn, choiceOf(cairn, { virtualHost: true }), []).steps[1].consequences)).toMatch(/http:\/\/<bucket>\.s3-test-store\.192\.0\.2\.10\.nip\.io/);
    expect(text(changePlan(VHOST_STORE, vhost, choiceOf(vhost, { virtualHost: false }), []).steps[0].consequences)).toMatch(/path-style only/);
    expect(text(exposePlan(STORE, exposureView({ ...NEW_EXPOSURE, virtualHost: true }, onK4all()).choice, []).steps[1].consequences)).toMatch(/<bucket>\.s3-test-store/);
  });

  it("says cert-manager issues a new certificate when *.<host> joins or leaves an issuer's TLS entry", () => {
    const [handMade] = storeExposures(STORE, [HAND_MADE_INGRESS]);
    const lines = text(changePlan(STORE, handMade, exposureView({ ...changeForm(handMade), virtualHost: true }, withCertManager({ changing: HAND_MADE_INGRESS })).choice, []).steps[1].consequences);
    expect(lines).toMatch(/cert-manager issues a new certificate .*\*\.s3\.example\.org/);
  });

  describe('when the second preview is not applied, Cairn says what was and what was not', () => {
    it('option on: the store lists the names, the Ingress was not changed, the store keeps answering on its host', () => {
      const s = changePlan(STORE, cairn, choiceOf(cairn, { virtualHost: true }), []).stopped;
      expect(s?.title).toMatch(/s3-test-store was not changed/);
      expect(text(s?.lines ?? [])).toMatch(/Applied: .*test-store.*s3-test-store\.192\.0\.2\.10\.nip\.io/);
      expect(text(s?.lines ?? [])).toMatch(/Not applied: .*Ingress s3-test-store/);
      expect(text(s?.lines ?? [])).toMatch(/keeps answering on s3-test-store\.192\.0\.2\.10\.nip\.io/);
    });

    it('option off: the Ingress lost the rule, the store still lists the names', () => {
      const s = changePlan(VHOST_STORE, vhost, choiceOf(vhost, { virtualHost: false }), []).stopped;
      expect(s?.title).toMatch(/hosting\.dnsNames of test-store was not changed/);
      expect(text(s?.lines ?? [])).toMatch(/keeps answering on s3-test-store\.192\.0\.2\.10\.nip\.io/);
      expect(text(s?.lines ?? [])).toMatch(/still lists/);
    });

    it('host change: RGW refuses the new host until hosting.dnsNames lists it', () => {
      const s = changePlan(VHOST_STORE, vhost, choiceOf(vhost, { host: 's3.example.net' }), []).stopped;
      expect(s?.title).toMatch(/RGW refuses s3\.example\.net/);
      expect(text(s?.lines ?? [])).toMatch(/Add s3\.example\.net/);
    });

    it("host change to the advertised endpoint's name: RGW accepts it (Rook adds it), so nothing is refused and no Add is promised", () => {
      const advertised: Obj = {
        ...VHOST_STORE,
        spec: { ...VHOST_STORE.spec, hosting: { ...VHOST_STORE.spec.hosting, advertiseEndpoint: { dnsName: 's3.example.net', port: 443, useTls: true } } },
      };
      const p = changePlan(advertised, vhost, choiceOf(vhost, { host: 's3.example.net' }), [VHOST_INGRESS]);
      expect(order(p)).toEqual(['ingress update', 'store update']);
      expect(p.steps[1].warning).toBeUndefined();
      expect(p.stopped?.title).not.toMatch(/RGW refuses/);
      expect(text(p.stopped?.lines ?? [])).not.toMatch(/offers Add/);
    });

    it('Remove: the Exposure is gone, the store still lists the names', () => {
      const s = removePlan(VHOST_STORE, vhost, []).stopped;
      expect(text(s?.lines ?? [])).toMatch(/Applied: .*Ingress s3-test-store/);
      expect(text(s?.lines ?? [])).toMatch(/still lists/);
    });

    it('is nothing to say with one preview', () => {
      expect(removePlan(STORE, cairn, []).stopped).toBeNull();
    });
  });
});

describe("a new store's accepted host names, from the create-store form", () => {
  it('go into its spec, and its preview says RGW accepts only them, with no restart', () => {
    const cr = dnsNamesUpdate(objectStoreCR({ ...DEFAULT_STORE_FORM, name: 'test-store' }), { add: 's3-test-store.192.0.2.10.nip.io' }) as Obj;
    expect(cr.spec.hosting).toEqual({ dnsNames: VHOST_NAMES });
    const lines = dnsNamesConsequences(null, cr, null).join('\n');
    expect(lines).toMatch(/RGW accepts only/);
    expect(lines).not.toMatch(/restart/);
  });
});

describe('bucket names with dots in virtual-host style with TLS', () => {
  const VHOST_TLS: Obj = {
    ...VHOST_INGRESS,
    metadata: { ...VHOST_INGRESS.metadata, annotations: { 'cert-manager.io/cluster-issuer': 'lab-ca' } },
    spec: { ...VHOST_INGRESS.spec, tls: [{ hosts: ['s3-test-store.192.0.2.10.nip.io', '*.s3-test-store.192.0.2.10.nip.io'], secretName: 's3-test-store-tls' }] },
  };

  it('are noted for the claims of a store that serves buckets virtual-host style with TLS', () => {
    expect(bucketNameNote(STORE, [VHOST_TLS])).toMatch(/dots/);
    expect(bucketNameNote(STORE, [VHOST_TLS])).toContain('test-store');
  });

  it('are not noted without virtual-host style, without TLS, or without a store', () => {
    expect(bucketNameNote(STORE, [VHOST_INGRESS])).toBeNull();
    expect(bucketNameNote(STORE, [HAND_MADE_INGRESS])).toBeNull();
    expect(bucketNameNote(null, [VHOST_TLS])).toBeNull();
  });
});

describe('virtual-host style off while the store lists names of its own', () => {
  const HOST = 's3-test-store.192.0.2.10.nip.io';
  const [vhost] = storeExposures(STORE, [VHOST_INGRESS]);
  const choice = exposureView({ ...changeForm(vhost), virtualHost: false }, onK4all({ changing: VHOST_INGRESS })).choice;

  it("says RGW then refuses the Exposure's own host: the list stays set with the user's entry", () => {
    const p = changePlan(VHOST_STORE, vhost, choice, [VHOST_INGRESS]);
    expect(p.steps[1].consequences.join('\n')).toMatch(/refuses requests for s3-test-store\.192\.0\.2\.10\.nip\.io \(Ingress s3-test-store\)/);
    expect(p.steps[0].consequences.join('\n')).toMatch(new RegExp(`${HOST.replace(/\./g, '\\.')} among them`));
  });

  it('says nothing of the kind once only the names of Cairn were listed', () => {
    const onlyCairn = { ...STORE, spec: { ...STORE.spec, hosting: { dnsNames: VHOST_NAMES } } };
    const p = changePlan(onlyCairn, vhost, choice, [VHOST_INGRESS]);
    expect(p.steps.map(s => s.consequences.join('\n')).join('\n')).not.toMatch(/among them|RGW then refuses/);
  });
});

describe('a set list that lacks the host of virtual-host style', () => {
  /* After a host change whose store preview was not applied: the Ingress serves s3.example.net, the store still lists the old host. */
  const moved = { ...VHOST_INGRESS, spec: { ...VHOST_INGRESS.spec, rules: VHOST_INGRESS.spec.rules.map((r: any) => ({ ...r, host: r.host.replace('s3-test-store.192.0.2.10.nip.io', 's3.example.net') })) } };
  const [x] = storeExposures(STORE, [moved]);
  const choice = exposureView(changeForm(x), onK4all({ changing: moved })).choice;

  it("is listed by the band's Add, not by Change: Change with no edit has nothing to change", () => {
    expect(changePlan(VHOST_STORE, x, choice, [moved]).steps).toEqual([]);
    expect(refusedHostWarning(VHOST_STORE, x)).toMatch(/^RGW refuses requests for s3\.example\.net: /);
    expect(addHostStep(VHOST_STORE, x, [moved])?.after?.spec.hosting.dnsNames).toEqual([...VHOST_STORE.spec.hosting.dnsNames, 's3.example.net']);
  });

  it('leaves a list that is not set alone: only turning the option on sets it', () => {
    expect(changePlan(STORE, x, choice, [moved]).steps).toEqual([]);
  });
});

describe('a host change together with turning virtual-host style off, when the store preview is not applied', () => {
  it("says RGW refuses the new host, and points to the band's Add, with the option off or on", () => {
    const [vhost] = storeExposures(STORE, [VHOST_INGRESS]);
    const choice = exposureView({ ...changeForm(vhost), virtualHost: false, host: 's3.example.net' }, onK4all({ changing: VHOST_INGRESS })).choice;
    const p = changePlan(VHOST_STORE, vhost, choice, []);
    expect(p.steps.map(s => s.target)).toEqual(['ingress', 'store']);
    expect(p.stopped?.title).toMatch(/RGW refuses s3\.example\.net/);
    const on = changePlan(VHOST_STORE, vhost, exposureView({ ...changeForm(vhost), host: 's3.example.net' }, onK4all({ changing: VHOST_INGRESS })).choice, []);
    for (const lines of [p.stopped?.lines, on.stopped?.lines].map(l => (l ?? []).join('\n'))) {
      expect(lines).toMatch(/store page warns on the Exposure s3-test-store and offers Add/);
      expect(lines).not.toMatch(/Change the Exposure .* again/);
    }
  });
});

/* An Ingress made by hand that serves test-store on two hosts. */
const TWO_HOSTS_INGRESS: Obj = {
  ...HAND_MADE_INGRESS,
  spec: { ...HAND_MADE_INGRESS.spec, rules: [...HAND_MADE_INGRESS.spec.rules, { ...HAND_MADE_INGRESS.spec.rules[0], host: 's3.lab.example.org' }] },
};

describe("an Exposure's host missing from the store's accepted host names (hosting.dnsNames)", () => {
  /* test-store after someone listed one host of their own in hosting.dnsNames. */
  const LISTED: Obj = { ...STORE, spec: { ...STORE.spec, hosting: { dnsNames: ['s3.example.net'] } } };
  const exposures = storeExposures(STORE, [CAIRN_INGRESS, HAND_MADE_INGRESS, SHARED_INGRESS]);

  it('warns on every Exposure whose host the list lacks, Cairn\'s, made by hand or shared: RGW refuses requests for it', () => {
    expect(exposures.map(x => x.kind)).toEqual(['cairn', 'handMade', 'shared']);
    const [cairn, handMade, shared] = exposures.map(x => refusedHostWarning(LISTED, x));
    expect(cairn).toMatch(/^RGW refuses requests for s3-test-store\.192\.0\.2\.10\.nip\.io: /);
    expect(cairn).toMatch(/hosting\.dnsNames of test-store/);
    expect(handMade).toMatch(/^RGW refuses requests for s3\.example\.org: /);
    expect(shared).toMatch(/^RGW refuses requests for tools\.example\.org: /);
  });

  it('checks every host of the Exposure, not only the first', () => {
    const [x] = storeExposures(STORE, [TWO_HOSTS_INGRESS]);
    const first: Obj = { ...STORE, spec: { ...STORE.spec, hosting: { dnsNames: ['s3.example.org'] } } };
    expect(refusedHostWarning(first, x)).toMatch(/^RGW refuses requests for s3\.lab\.example\.org: .*does not list it,/);
    expect(refusedHostWarning(LISTED, x)).toMatch(/^RGW refuses requests for s3\.example\.org and s3\.lab\.example\.org: .*does not list them,/);
    const both: Obj = { ...STORE, spec: { ...STORE.spec, hosting: { dnsNames: ['s3.lab.example.org', 's3.example.org'] } } };
    expect(refusedHostWarning(both, x)).toBeNull();
  });

  it("names each refused host of the store's other Exposures in a preview of the list", () => {
    const lines = dnsNamesConsequences(STORE, LISTED, [TWO_HOSTS_INGRESS]).join('\n');
    expect(lines).toMatch(/refuses requests for s3\.example\.org \(Ingress s3-public\) and s3\.lab\.example\.org \(Ingress s3-public\): clients on them get errors until they are listed too/);
  });

  it('does not warn on a host the list names', () => {
    // VHOST_STORE lists Cairn's host and s3.example.org, not tools.example.org.
    expect(exposures.map(x => refusedHostWarning(VHOST_STORE, x) !== null)).toEqual([false, false, true]);
  });

  it('does not warn when the list is empty or not set: RGW accepts any host', () => {
    const empty: Obj = { ...STORE, spec: { ...STORE.spec, hosting: { dnsNames: [] } } };
    for (const store of [STORE, empty, ADVERTISED_STORE]) expect(exposures.map(x => refusedHostWarning(store, x))).toEqual([null, null, null]);
  });

  it("does not warn on the advertised endpoint's name, which Rook adds to the list itself", () => {
    const both: Obj = { ...ADVERTISED_STORE, spec: { ...ADVERTISED_STORE.spec, hosting: { ...ADVERTISED_STORE.spec.hosting, dnsNames: ['s3.example.net'] } } };
    expect(exposures.map(x => refusedHostWarning(both, x) !== null)).toEqual([true, false, true]);
  });

  it('does not warn on an Exposure that serves any host: it has no host to list', () => {
    const catchAll = { ...HAND_MADE_INGRESS, spec: { ingressClassName: 'traefik', defaultBackend: { service: { name: 'rook-ceph-rgw-test-store', port: { name: 'http' } } } } };
    const [x] = storeExposures(STORE, [catchAll]);
    expect(refusedHostWarning(LISTED, x)).toBeNull();
  });
});

describe("Add: the store's preview that lists an Exposure's host RGW refuses", () => {
  const LISTED: Obj = { ...STORE, spec: { ...STORE.spec, hosting: { dnsNames: ['s3.example.net'] } } };
  const ingresses = [CAIRN_INGRESS, HAND_MADE_INGRESS, SHARED_INGRESS];
  const [cairn, handMade, shared] = storeExposures(STORE, ingresses);
  const text = (lines: string[]) => lines.join('\n');

  it('adds only the host, after every entry listed: the list is set already, and Add widens it no further', () => {
    const step = addHostStep(LISTED, handMade, ingresses);
    expect(step).toMatchObject({ target: 'store', op: 'update', before: LISTED });
    expect(step?.after?.spec.hosting.dnsNames).toEqual(['s3.example.net', 's3.example.org']);
  });

  it('adds every host of the Exposure that the list lacks, and only those', () => {
    const [x] = storeExposures(STORE, [TWO_HOSTS_INGRESS]);
    const first: Obj = { ...STORE, spec: { ...STORE.spec, hosting: { dnsNames: ['s3.example.org'] } } };
    expect(addHostStep(first, x, [TWO_HOSTS_INGRESS])?.after?.spec.hosting.dnsNames).toEqual(['s3.example.org', 's3.lab.example.org']);
    expect(addHostStep(LISTED, x, [TWO_HOSTS_INGRESS])?.after?.spec.hosting.dnsNames).toEqual(['s3.example.net', 's3.example.org', 's3.lab.example.org']);
    expect(text(addHostStep(LISTED, x, [TWO_HOSTS_INGRESS])?.consequences ?? [])).toMatch(/s3\.example\.org and s3\.lab\.example\.org, the hosts of the Ingress s3-public, join the list/);
  });

  it('is patched as the whole list, with a test of the list read', () => {
    const step = addHostStep(LISTED, handMade, ingresses);
    expect(updatePatch(LISTED, step?.after as Obj)).toEqual([
      { op: 'test', path: '/spec/hosting/dnsNames', value: ['s3.example.net'] },
      { op: 'replace', path: '/spec/hosting/dnsNames', value: ['s3.example.net', 's3.example.org'] },
    ]);
  });

  it('says the host joins the list, the gateways restart, and which hosts RGW still refuses', () => {
    const lines = text(addHostStep(LISTED, handMade, ingresses)?.consequences ?? []);
    expect(lines).toMatch(/s3\.example\.org, the host of the Ingress s3-public, joins the list/);
    expect(lines).toMatch(/restarts the gateways of test-store/);
    expect(lines).not.toMatch(/in-cluster names/);
    expect(lines).toMatch(/refuses requests for s3-test-store\.192\.0\.2\.10\.nip\.io \(Ingress s3-test-store\) and tools\.example\.org \(Ingress storage-tools\)/);
    expect(lines).not.toMatch(/\(Ingress s3-public\)/);
  });

  it("adds a shared Exposure's host too, after the entries listed", () => {
    const step = addHostStep(VHOST_STORE, shared, ingresses);
    expect(step?.after?.spec.hosting.dnsNames).toEqual([...VHOST_STORE.spec.hosting.dnsNames, 'tools.example.org']);
    expect(text(step?.consequences ?? [])).not.toMatch(/in-cluster names/);
  });

  it("names the advertised endpoint's name among those Rook adds itself, and does not count its Exposure as refused", () => {
    const both: Obj = { ...ADVERTISED_STORE, spec: { ...ADVERTISED_STORE.spec, hosting: { ...ADVERTISED_STORE.spec.hosting, dnsNames: ['s3.example.net'] } } };
    const lines = text(addHostStep(both, cairn, ingresses)?.consequences ?? []);
    expect(lines).toMatch(/\(and rook-ceph-rgw-test-store\.rook-ceph\.svc and s3\.example\.org, which Rook adds itself\)/);
    expect(lines).toMatch(/refuses requests for tools\.example\.org \(Ingress storage-tools\): clients on it get errors until it is listed too/);
    expect(lines).not.toMatch(/\(Ingress s3-public\)/);
  });

  it('is none when RGW accepts the host as the store is read now: listed meanwhile, or the list no longer set', () => {
    expect(addHostStep(VHOST_STORE, cairn, ingresses)).toBeNull();
    expect(addHostStep(VHOST_STORE, handMade, ingresses)).toBeNull();
    // Adding to a list that is not set would set it, and RGW would refuse every other host.
    expect(addHostStep(STORE, handMade, ingresses)).toBeNull();
  });
});

describe("Expose and a host change on a store whose hosting.dnsNames is set without the host", () => {
  const HOST = 's3-test-store.192.0.2.10.nip.io';
  /* test-store after a Remove left its list set: the in-cluster names and a host of the user's (lab round, s3a). */
  const LEFT: Obj = { ...STORE, spec: { ...STORE.spec, hosting: { dnsNames: [...VHOST_NAMES.slice(1), 's3-alt.example.org'] } } };
  const order = (p: { steps: { target: string; op: string }[] }) => p.steps.map(s => `${s.target} ${s.op}`);
  const names = (o?: Obj) => o?.spec?.hosting?.dnsNames;
  const expose = (store: Obj) => exposePlan(store, exposureView(NEW_EXPOSURE, onK4all()).choice, []);

  it('Expose: the store lists the host first, then the Ingress is created, so RGW never refuses it', () => {
    const p = expose(LEFT);
    expect(order(p)).toEqual(['store update', 'ingress create']);
    expect(p.steps[0].before).toBe(LEFT);
    expect(names(p.steps[0].after)).toEqual([...LEFT.spec.hosting.dnsNames, HOST]);
  });

  it("Expose: the store's preview says the host joins the list and the gateways restart; neither preview speaks of a wildcard rule", () => {
    const [st, ing] = expose(LEFT).steps.map(s => s.consequences.join('\n'));
    expect(st).toMatch(/does not list s3-test-store\.192\.0\.2\.10\.nip\.io, which the Ingress s3-test-store serves/);
    expect(st).toMatch(/restarts the gateways of test-store/);
    expect(st).toMatch(/The Ingress's preview follows: the Ingress s3-test-store for s3-test-store\.192\.0\.2\.10\.nip\.io/);
    expect(ing).toMatch(/Since the previous preview the hosting\.dnsNames of test-store lists s3-test-store\.192\.0\.2\.10\.nip\.io, so RGW accepts requests for it/);
    expect(`${st}\n${ing}`).not.toMatch(/\*\.s3|<bucket>\.s3/);
  });

  it('Expose: when the Ingress preview is not applied, the store lists the host and Expose again needs only the Ingress', () => {
    const s = expose(LEFT).stopped;
    expect(s?.title).toBe('The Ingress s3-test-store was not created');
    expect(s?.lines.join('\n')).toMatch(/Expose test-store again to finish: s3-test-store\.192\.0\.2\.10\.nip\.io is listed already/);
    const listed: Obj = { ...LEFT, spec: { ...LEFT.spec, hosting: { dnsNames: [...LEFT.spec.hosting.dnsNames, HOST] } } };
    expect(order(expose(listed))).toEqual(['ingress create']);
  });

  describe('Change, with virtual-host style off', () => {
    const [cairn] = storeExposures(STORE, [CAIRN_INGRESS]);
    /* LEFT once Expose listed Cairn's host. */
    const LISTED: Obj = { ...LEFT, spec: { ...LEFT.spec, hosting: { dnsNames: [...LEFT.spec.hosting.dnsNames, HOST] } } };
    const change = (store: Obj, f: Partial<ExposureForm>) =>
      changePlan(store, cairn, exposureView({ ...changeForm(cairn), ...f }, onK4all({ changing: CAIRN_INGRESS })).choice, [CAIRN_INGRESS]);

    it('a host change lists the new host first, keeps the old one, then moves the Ingress', () => {
      const p = change(LISTED, { host: 's3.example.net' });
      expect(order(p)).toEqual(['store update', 'ingress update']);
      expect(names(p.steps[0].after)).toEqual([...LISTED.spec.hosting.dnsNames, 's3.example.net']);
      expect(p.steps[1].after?.spec.rules.map((r: any) => r.host)).toEqual(['s3.example.net']);
      expect(p.stopped?.title).toBe('The Ingress s3-test-store was not changed');
      expect(p.stopped?.lines.join('\n')).toMatch(/test-store keeps answering on s3-test-store\.192\.0\.2\.10\.nip\.io/);
    });

    it('a host change away from a host RGW refuses already: when the Ingress preview is not applied, Cairn says to Change again, not to Add', () => {
      const s = change(LEFT, { host: 's3.example.net' }).stopped;
      expect(s?.title).toBe('The Ingress s3-test-store was not changed');
      const lines = s?.lines.join('\n') ?? '';
      expect(lines).toMatch(/RGW still refuses s3-test-store\.192\.0\.2\.10\.nip\.io, which the Ingress s3-test-store serves/);
      expect(lines).toMatch(/Change the Exposure s3-test-store again to finish: s3\.example\.net is listed already/);
      expect(lines).not.toMatch(/Add s3-test-store|offers Add/);
    });

    it("changes no list when the host stays: a host the list lacks already is the band's Add", () => {
      expect(order(change(LEFT, { className: 'nginx' }))).toEqual(['ingress update']);
    });

    it('leaves a list that is not set alone, and needs no step for a host listed already', () => {
      expect(order(change(STORE, { host: 's3.example.net' }))).toEqual(['ingress update']);
      const both: Obj = { ...LISTED, spec: { ...LISTED.spec, hosting: { dnsNames: [...LISTED.spec.hosting.dnsNames, 's3.example.net'] } } };
      expect(order(change(both, { host: 's3.example.net' }))).toEqual(['ingress update']);
    });
  });

  it('adds only the host, as Add does: a set list without the in-cluster names does not gain them', () => {
    const own: Obj = { ...STORE, spec: { ...STORE.spec, hosting: { dnsNames: ['s3.example.org'] } } };
    const [st] = expose(own).steps;
    expect(names(st.after)).toEqual(['s3.example.org', HOST]);
    expect(st.consequences.join('\n')).not.toMatch(/in-cluster names/);
  });

  it("needs no store step when RGW accepts the host: no list, the host listed, or the advertised endpoint's name", () => {
    expect(order(expose(STORE))).toEqual(['ingress create']);
    const advertised: Obj = { ...LEFT, spec: { ...LEFT.spec, hosting: { ...LEFT.spec.hosting, advertiseEndpoint: { dnsName: HOST, port: 80 } } } };
    expect(order(expose(advertised))).toEqual(['ingress create']);
  });

  it('is never needed from the create-store form: a new store has no list unless virtual-host style put the host in it', () => {
    expect(objectStoreCR({ ...DEFAULT_STORE_FORM, name: 'test-store' }).spec.hosting).toBeUndefined();
    expect(order(expose(CREATED_STORE))).toEqual(['ingress create']);
  });
});

describe('the restart of the gateways on a change of hosting.dnsNames', () => {
  const LISTED: Obj = { ...STORE, spec: { ...STORE.spec, hosting: { dnsNames: ['s3.example.net'] } } };
  const gateways = (instances?: number): Obj => {
    const gateway = { ...STORE.spec.gateway, instances };
    if (instances === undefined) delete gateway.instances;
    return { ...STORE, spec: { ...STORE.spec, gateway } };
  };
  const restart = (store: Obj) =>
    dnsNamesConsequences(store, { ...store, spec: { ...store.spec, hosting: LISTED.spec.hosting } }, [])
      .filter(l => /restart/.test(l))
      .join('\n');

  it('says a store with one gateway does not answer until the new one is ready: Rook stops the old one first', () => {
    for (const store of [gateways(1), gateways(undefined)]) {
      expect(restart(store)).toMatch(/With one gateway, test-store does not answer until the new gateway is ready/);
      expect(restart(store)).not.toMatch(/in flight/);
    }
  });

  it('says only requests in flight fail with two gateways or more, which restart one after the other', () => {
    expect(restart(gateways(2))).toMatch(/Requests in flight while a gateway restarts fail/);
    expect(restart(gateways(2))).not.toMatch(/does not answer/);
  });

  it("says it in Add's preview too", () => {
    const [handMade] = storeExposures(STORE, [HAND_MADE_INGRESS]);
    expect(addHostStep(LISTED, handMade, [HAND_MADE_INGRESS])?.consequences.join('\n')).toMatch(/With one gateway, test-store does not answer/);
  });
});
