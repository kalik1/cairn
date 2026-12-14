# Cairn

Cairn is a Ceph storage console for Rook, run as a Headlamp plugin: it shows
a Rook cluster's state and changes it through Rook resources.

## Language

### Object storage

**Cluster endpoint**:
The address where an object store's gateways answer inside the cluster, as Rook reports it.
_Avoid_: internal endpoint, endpoint (alone, once a store has an Exposed endpoint)

**Exposure**:
What makes an object store reachable from outside the cluster: a host name served by the cluster's ingress controller and routed to the store's gateways. An administrator's choice, made on the store.
_Avoid_: external access, public access, publishing

**Bucket StorageClass**:
A StorageClass that hands out buckets of one object store to bucket claims. It carries no address of its own.
_Avoid_: bucket class, OBC class

**Bucket claim**:
An app's request, in its own namespace, for a bucket from a bucket StorageClass; the app gets the store's Cluster endpoint and keys of its own.
_Avoid_: OBC (in text for people), bucket request

**Exposed endpoint**:
The address of an Exposure, the one S3 clients outside the cluster use.
_Avoid_: external endpoint (in Rook "external" means gateways outside Kubernetes), public endpoint (a nip.io name on a LAN address is not public)
