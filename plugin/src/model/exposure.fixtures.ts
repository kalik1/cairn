/*
 * Objects for the Exposure model tests. The IngressClasses and Ingresses
 * were read on a k4all test cluster (Traefik v3.7.20, chart 42.4.3): the
 * ingress address, domain names and UIDs replaced, managedFields dropped.
 * The store and its Exposure are shaped by hand after Rook 1.21.2 (the
 * store of object.test.ts plus its uid). 192.0.2.x is a documentation
 * range, not a private one.
 */

import { Obj } from './types';

export const STORE: Obj = {
  apiVersion: 'ceph.rook.io/v1',
  kind: 'CephObjectStore',
  metadata: { name: 'test-store', namespace: 'rook-ceph', uid: '00000000-0000-4000-8000-000500000001', resourceVersion: '501', generation: 1 },
  spec: {
    metadataPool: { failureDomain: 'host', replicated: { size: 3 } },
    dataPool: { failureDomain: 'host', replicated: { size: 3 } },
    preservePoolsOnDelete: false,
    gateway: { port: 80, instances: 1, resources: { requests: { cpu: '100m', memory: '256Mi' }, limits: { memory: '1Gi' } } },
  },
  status: {
    endpoints: { insecure: ['http://rook-ceph-rgw-test-store.rook-ceph.svc:80'], secure: [] },
    info: { endpoint: 'http://rook-ceph-rgw-test-store.rook-ceph.svc:80' },
    phase: 'Ready',
  },
};

/**
 * test-store as the API server answers the create-store form's POST: the
 * form's CephObjectStore with a uid, before Rook reports any status.
 */
export const CREATED_STORE: Obj = {
  apiVersion: 'ceph.rook.io/v1',
  kind: 'CephObjectStore',
  metadata: { name: 'test-store', namespace: 'rook-ceph', uid: '00000000-0000-4000-8000-000500000009', resourceVersion: '509', generation: 1, creationTimestamp: '2026-12-13T10:00:00Z' },
  spec: {
    metadataPool: { failureDomain: 'host', replicated: { size: 3 } },
    dataPool: { failureDomain: 'host', replicated: { size: 3 } },
    preservePoolsOnDelete: true,
    gateway: { port: 80, instances: 1, resources: { requests: { cpu: '500m', memory: '1Gi' }, limits: { memory: '2Gi' } } },
  },
};

/** A store whose gateways serve HTTPS only: its Service has no `http` port. */
export const HTTPS_ONLY_STORE: Obj = {
  ...STORE,
  metadata: { ...STORE.metadata, name: 'tls-store', uid: '00000000-0000-4000-8000-000500000008' },
  spec: { ...STORE.spec, gateway: { securePort: 443, instances: 1, sslCertificateRef: 'tls-store-cert' } },
};

/* k4all's classes: Traefik's own (the default) and its ingress-nginx compatibility class. */
export const K4ALL_CLASSES: Obj[] = [
  {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'IngressClass',
    metadata: {
      name: 'nginx',
      uid: '00000000-0000-4000-8000-000100000001',
      annotations: { 'ingressclass.kubernetes.io/is-default-class': 'false', 'meta.helm.sh/release-name': 'traefik', 'meta.helm.sh/release-namespace': 'traefik' },
      labels: { 'app.kubernetes.io/managed-by': 'Helm' },
    },
    spec: { controller: 'k8s.io/ingress-nginx' },
  },
  {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'IngressClass',
    metadata: {
      name: 'traefik',
      uid: '00000000-0000-4000-8000-000100000002',
      annotations: { 'ingressclass.kubernetes.io/is-default-class': 'true', 'meta.helm.sh/release-name': 'traefik', 'meta.helm.sh/release-namespace': 'traefik' },
      labels: { 'app.kubernetes.io/name': 'traefik', 'app.kubernetes.io/version': 'v3.7.20', 'helm.sh/chart': 'traefik-42.4.3' },
    },
    spec: { controller: 'traefik.io/ingress-controller' },
  },
];

/* A cluster without k4all: ingress-nginx, its class the default. */
export const NGINX_CLASSES: Obj[] = [
  {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'IngressClass',
    metadata: { name: 'nginx', uid: '00000000-0000-4000-8000-000500000030', annotations: { 'ingressclass.kubernetes.io/is-default-class': 'true' } },
    spec: { controller: 'k8s.io/ingress-nginx' },
  },
];

const lb = { loadBalancer: { ingress: [{ ip: '192.0.2.10', ports: [{ port: 80, protocol: 'TCP' }, { port: 443, protocol: 'TCP' }] }] } };
const rule = (host: string, service: string, port: Record<string, unknown>, path = '/') => ({
  host,
  http: { paths: [{ backend: { service: { name: service, port } }, path, pathType: 'Prefix' }] },
});

/* Headlamp's Ingress as the k4all operator writes it: the dashboard-host annotation, and a second rule from update-routes.sh. No labels. */
export const HEADLAMP_INGRESS: Obj = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'Ingress',
  metadata: {
    name: 'headlamp',
    namespace: 'headlamp',
    uid: '00000000-0000-4000-8000-000200000004',
    resourceVersion: '104',
    annotations: {
      'k4all.magesgate.com/dashboard-host': 'dashboard.192.0.2.10.nip.io',
      'traefik.ingress.kubernetes.io/router.middlewares': 'traefik-redirect-https@kubernetescrd',
    },
  },
  spec: {
    ingressClassName: 'traefik',
    rules: [rule('dashboard.192.0.2.10.nip.io', 'headlamp', { number: 4466 }), rule('dashboard.cp-1.example.com', 'headlamp', { number: 4466 })],
  },
  status: lb,
};

export const ARGO_INGRESS: Obj = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'Ingress',
  metadata: {
    name: 'argocd-server',
    namespace: 'argocd',
    uid: '00000000-0000-4000-8000-000200000001',
    resourceVersion: '101',
    annotations: { 'traefik.ingress.kubernetes.io/router.middlewares': 'traefik-redirect-https@kubernetescrd' },
  },
  spec: {
    ingressClassName: 'traefik',
    rules: [rule('argo.192.0.2.10.nip.io', 'argocd-server', { number: 80 }), rule('argo.cp-1.example.com', 'argocd-server', { number: 80 })],
  },
  status: lb,
};

/* Hangar's Ingress for a VM: owned by a VirtualMachine, not by a store. */
export const VM_INGRESS: Obj = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'Ingress',
  metadata: {
    name: 'vm1-web-3a7c2',
    namespace: 'apps',
    uid: '00000000-0000-4000-8000-000200000006',
    resourceVersion: '105',
    annotations: { 'traefik.ingress.kubernetes.io/router.entrypoints': 'websecure', 'traefik.ingress.kubernetes.io/router.tls': 'true' },
    ownerReferences: [{ apiVersion: 'kubevirt.io/v1', kind: 'VirtualMachine', name: 'vm1', uid: '00000000-0000-4000-8000-000200000005', controller: true }],
  },
  spec: { ingressClassName: 'traefik', rules: [rule('vm1-apps.192.0.2.10.nip.io', 'vm1-cluster', { name: 'tcp-8443' })] },
  status: lb,
};

/* The Ingresses of a k4all test cluster other than Cairn's. */
export const K4ALL_INGRESSES: Obj[] = [ARGO_INGRESS, HEADLAMP_INGRESS, VM_INGRESS];

/* k4all's ClusterConfig as operators up to v0.7.2 report it: no status.ingress (spec left out). */
export const OLD_CLUSTER_CONFIG: Obj = {
  apiVersion: 'k4all.magesgate.com/v1alpha1',
  kind: 'ClusterConfig',
  metadata: { name: 'k4all-cluster-config', uid: '00000000-0000-4000-8000-000600000001', resourceVersion: '601', generation: 4 },
  status: {
    activeCNI: 'cilium',
    conditions: [{ type: 'Reconciled', status: 'True', reason: 'Reconciled', lastTransitionTime: '2026-12-01T10:00:00Z' }],
    lastReconcileTime: '2026-12-13T09:00:00Z',
    observedGeneration: 4,
  },
};

/* The same ClusterConfig once the operator publishes where its ingress controller answers (k4all-operator#129, k4all ADR-0013). */
export const CLUSTER_CONFIG: Obj = {
  ...OLD_CLUSTER_CONFIG,
  status: { ...OLD_CLUSTER_CONFIG.status, ingress: { ip: '192.0.2.10', domain: '192.0.2.10.nip.io', className: 'traefik' } },
};

/** The ClusterConfig with its status.ingress replaced: a domain the admin chose (k4all-operator#131), another class. */
export const clusterConfigWith = (ingress: Record<string, string> | undefined): Obj => ({ ...CLUSTER_CONFIG, status: { ...CLUSTER_CONFIG.status, ingress } });

/* Cairn's Exposure of test-store, as the API server returns it. */
export const CAIRN_INGRESS: Obj = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'Ingress',
  metadata: {
    name: 's3-test-store',
    namespace: 'rook-ceph',
    uid: '00000000-0000-4000-8000-000500000003',
    resourceVersion: '503',
    generation: 1,
    ownerReferences: [{ apiVersion: 'ceph.rook.io/v1', kind: 'CephObjectStore', name: 'test-store', uid: '00000000-0000-4000-8000-000500000001' }],
  },
  spec: { ingressClassName: 'traefik', rules: [rule('s3-test-store.192.0.2.10.nip.io', 'rook-ceph-rgw-test-store', { name: 'http' })] },
  status: lb,
};

/* Cairn's Exposure of another store in the same namespace. */
export const OTHER_STORE_INGRESS: Obj = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'Ingress',
  metadata: {
    name: 's3-other',
    namespace: 'rook-ceph',
    uid: '00000000-0000-4000-8000-000500000006',
    resourceVersion: '506',
    ownerReferences: [{ apiVersion: 'ceph.rook.io/v1', kind: 'CephObjectStore', name: 'other', uid: '00000000-0000-4000-8000-000500000007' }],
  },
  spec: { ingressClassName: 'traefik', rules: [rule('s3-other.192.0.2.10.nip.io', 'rook-ceph-rgw-other', { name: 'http' })] },
  status: lb,
};

/* An Ingress made by hand for test-store: its backend port by number, a cert-manager issuer and a TLS section, an annotation of its own. */
export const HAND_MADE_INGRESS: Obj = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'Ingress',
  metadata: {
    name: 's3-public',
    namespace: 'rook-ceph',
    uid: '00000000-0000-4000-8000-000500000004',
    resourceVersion: '504',
    annotations: { 'cert-manager.io/cluster-issuer': 'lab-ca', 'team.example.org/owner': 'storage' },
  },
  spec: {
    ingressClassName: 'traefik',
    tls: [{ hosts: ['s3.example.org'], secretName: 's3-public-tls' }],
    rules: [rule('s3.example.org', 'rook-ceph-rgw-test-store', { number: 80 })],
  },
  status: lb,
};

/* An Ingress made by hand that routes /s3 to test-store and everything else to the Ceph dashboard. */
export const SHARED_INGRESS: Obj = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'Ingress',
  metadata: { name: 'storage-tools', namespace: 'rook-ceph', uid: '00000000-0000-4000-8000-000500000005', resourceVersion: '505' },
  spec: {
    ingressClassName: 'traefik',
    rules: [
      {
        host: 'tools.example.org',
        http: {
          paths: [
            { path: '/s3', pathType: 'Prefix', backend: { service: { name: 'rook-ceph-rgw-test-store', port: { name: 'http' } } } },
            { path: '/', pathType: 'Prefix', backend: { service: { name: 'rook-ceph-mgr-dashboard', port: { name: 'http-dashboard' } } } },
          ],
        },
      },
    ],
  },
  status: lb,
};

/*
 * cert-manager v1 objects. lab-selfsigned was read on the k4all test
 * cluster. The others are shaped by hand after cert-manager's v1 types
 * (that cluster had no CA, ACME or namespaced issuer and no failing
 * Certificate).
 */
const ready = (reason: string, message: string) => ({
  conditions: [{ type: 'Ready', status: 'True', reason, message, observedGeneration: 1, lastTransitionTime: '2026-11-20T00:49:21Z' }],
});

export const SELFSIGNED_ISSUER: Obj = {
  apiVersion: 'cert-manager.io/v1',
  kind: 'ClusterIssuer',
  metadata: { name: 'lab-selfsigned', uid: '00000000-0000-4000-8000-000300000001', resourceVersion: '101', generation: 1 },
  spec: { selfSigned: {} },
  status: { conditions: [{ type: 'Ready', status: 'True', reason: 'IsReady', observedGeneration: 1, lastTransitionTime: '2026-11-20T00:49:21Z' }] },
};

export const CA_ISSUER: Obj = {
  apiVersion: 'cert-manager.io/v1',
  kind: 'ClusterIssuer',
  metadata: { name: 'lab-ca', uid: '00000000-0000-4000-8000-000500000010' },
  spec: { ca: { secretName: 'lab-ca-key-pair' } },
  status: ready('KeyPairVerified', 'Signing CA verified'),
};

/* Let's Encrypt, solving with HTTP-01 only. */
export const ACME_HTTP01_ISSUER: Obj = {
  apiVersion: 'cert-manager.io/v1',
  kind: 'ClusterIssuer',
  metadata: { name: 'letsencrypt-http', uid: '00000000-0000-4000-8000-000500000011' },
  spec: {
    acme: {
      server: 'https://acme-v02.api.letsencrypt.org/directory',
      email: 'admin@example.org',
      privateKeySecretRef: { name: 'letsencrypt-http-account' },
      solvers: [{ http01: { ingress: { ingressClassName: 'traefik' } } }],
    },
  },
  status: { acme: { uri: 'https://acme-v02.api.letsencrypt.org/acme/acct/000000' }, ...ready('ACMEAccountRegistered', 'The ACME account was registered with the ACME server') },
};

/* Let's Encrypt, solving with DNS-01 for example.org. */
export const ACME_DNS01_ISSUER: Obj = {
  apiVersion: 'cert-manager.io/v1',
  kind: 'ClusterIssuer',
  metadata: { name: 'letsencrypt-dns', uid: '00000000-0000-4000-8000-000500000012' },
  spec: {
    acme: {
      server: 'https://acme-v02.api.letsencrypt.org/directory',
      email: 'admin@example.org',
      privateKeySecretRef: { name: 'letsencrypt-dns-account' },
      solvers: [{ dns01: { cloudflare: { apiTokenSecretRef: { name: 'cloudflare-token', key: 'api-token' } } }, selector: { dnsZones: ['example.org'] } }],
    },
  },
  status: ready('ACMEAccountRegistered', 'The ACME account was registered with the ACME server'),
};

export const NOT_READY_ISSUER: Obj = {
  apiVersion: 'cert-manager.io/v1',
  kind: 'ClusterIssuer',
  metadata: { name: 'broken-ca', uid: '00000000-0000-4000-8000-000500000013' },
  spec: { ca: { secretName: 'missing-key-pair' } },
  status: {
    conditions: [
      {
        type: 'Ready',
        status: 'False',
        reason: 'ErrGetKeyPair',
        message: 'Error getting keypair for CA issuer: secrets "missing-key-pair" not found',
        observedGeneration: 1,
        lastTransitionTime: '2026-11-20T00:49:21Z',
      },
    ],
  },
};

export const CLUSTER_ISSUERS: Obj[] = [SELFSIGNED_ISSUER, CA_ISSUER, ACME_HTTP01_ISSUER, ACME_DNS01_ISSUER, NOT_READY_ISSUER];

/* An Issuer in the store's namespace. */
export const STORE_NS_ISSUER: Obj = {
  apiVersion: 'cert-manager.io/v1',
  kind: 'Issuer',
  metadata: { name: 'storage-selfsigned', namespace: 'rook-ceph', uid: '00000000-0000-4000-8000-000500000014' },
  spec: { selfSigned: {} },
  status: ready('IsReady', ''),
};

/*
 * The Certificate cert-manager's ingress-shim makes for Cairn's Exposure
 * with an issuer: named after the TLS Secret, owned by the Ingress.
 */
const shimmed = (status: Obj['status']): Obj => ({
  apiVersion: 'cert-manager.io/v1',
  kind: 'Certificate',
  metadata: {
    name: 's3-test-store-tls',
    namespace: 'rook-ceph',
    uid: '00000000-0000-4000-8000-000500000020',
    generation: 1,
    ownerReferences: [
      { apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', name: 's3-test-store', uid: '00000000-0000-4000-8000-000500000003', controller: true },
    ],
  },
  spec: {
    dnsNames: ['s3-test-store.192.0.2.10.nip.io'],
    issuerRef: { group: 'cert-manager.io', kind: 'ClusterIssuer', name: 'lab-ca' },
    secretName: 's3-test-store-tls',
    usages: ['digital signature', 'key encipherment'],
  },
  status,
});

/* Ready: the status of the live Certificate guestbook/guestbook-tls of the k4all test cluster, on Cairn's name. */
export const CERT_READY: Obj = shimmed({
  conditions: [
    {
      type: 'Ready',
      status: 'True',
      reason: 'Ready',
      message: 'Certificate is up to date and has not expired',
      observedGeneration: 1,
      lastTransitionTime: '2026-11-20T00:49:21Z',
    },
  ],
  notAfter: '2027-02-18T00:49:21Z',
  notBefore: '2026-11-20T00:49:21Z',
  renewalTime: '2027-01-19T00:49:21Z',
  revision: 1,
});

/* Just made: cert-manager is issuing it. */
export const CERT_WAITING: Obj = shimmed({
  conditions: [
    { type: 'Ready', status: 'False', reason: 'DoesNotExist', message: 'Issuing certificate as Secret does not exist', observedGeneration: 1, lastTransitionTime: '2026-12-13T10:00:00Z' },
    { type: 'Issuing', status: 'True', reason: 'DoesNotExist', message: 'Issuing certificate as Secret does not exist', observedGeneration: 1, lastTransitionTime: '2026-12-13T10:00:00Z' },
  ],
});

/* The ACME order failed: cert-manager retries later, with a back-off. */
export const CERT_FAILED: Obj = shimmed({
  conditions: [
    { type: 'Ready', status: 'False', reason: 'DoesNotExist', message: 'Issuing certificate as Secret does not exist', observedGeneration: 1, lastTransitionTime: '2026-12-13T10:00:00Z' },
    {
      type: 'Issuing',
      status: 'False',
      reason: 'Failed',
      message: 'The certificate request has failed to complete and will be retried: Failed to wait for order resource "s3-test-store-tls-1-1234567890" to become ready: order is in "invalid" state',
      observedGeneration: 1,
      lastTransitionTime: '2026-12-13T10:05:00Z',
    },
  ],
  lastFailureTime: '2026-12-13T10:05:00Z',
  failedIssuanceAttempts: 1,
});

/*
 * Virtual-host style buckets. Shaped by hand after Rook 1.21.2's
 * CephObjectStore CRD (spec.hosting: advertiseEndpoint {dnsName, port,
 * useTls}, dnsNames).
 */

/* The names Cairn lists for test-store's Exposure: the host, then the Service's in-cluster names. */
export const VHOST_NAMES = [
  's3-test-store.192.0.2.10.nip.io',
  'rook-ceph-rgw-test-store',
  'rook-ceph-rgw-test-store.rook-ceph',
  'rook-ceph-rgw-test-store.rook-ceph.svc.cluster.local',
];

/* test-store with virtual-host style on: Cairn's names in hosting.dnsNames, and an entry of the user's. */
export const VHOST_STORE: Obj = {
  ...STORE,
  metadata: { ...STORE.metadata, resourceVersion: '502' },
  spec: { ...STORE.spec, hosting: { dnsNames: [...VHOST_NAMES, 's3.example.org'] } },
};

/* test-store with an advertised endpoint set by hand (Cairn never sets one, ADR-0001), and no dnsNames. */
export const ADVERTISED_STORE: Obj = {
  ...STORE,
  spec: { ...STORE.spec, hosting: { advertiseEndpoint: { dnsName: 's3.example.org', port: 443, useTls: true } } },
};

/* Cairn's Exposure of test-store with virtual-host style: a second rule for *.<host> to the same backend. */
export const VHOST_INGRESS: Obj = {
  ...CAIRN_INGRESS,
  spec: {
    ingressClassName: 'traefik',
    rules: [
      rule('s3-test-store.192.0.2.10.nip.io', 'rook-ceph-rgw-test-store', { name: 'http' }),
      rule('*.s3-test-store.192.0.2.10.nip.io', 'rook-ceph-rgw-test-store', { name: 'http' }),
    ],
  },
};
