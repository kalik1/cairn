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
