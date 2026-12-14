# Bucket claims keep the Cluster endpoint; an Exposure is never advertised

An Exposure makes an object store reachable from outside the cluster, but
Cairn never sets the store's `hosting.advertiseEndpoint` to it. Bucket
claims, object store users and the store status keep the Cluster endpoint,
and handing the Exposed endpoint to people outside the cluster is an
administrator's job. This is how OpenShift Data Foundation does it, and what
Rook's own examples recommend: the advertised endpoint stays the Service, and
ingress hosts only go to `hosting.dnsNames`.

## Considered Options

- **Advertise the Exposure, opt-in per store.** A user who sees only their own
  namespace would find the Exposed endpoint in their claim's ConfigMap.
  Rejected because Rook "always uses the advertised endpoint to perform
  management operations". The Rook operator would then reach RGW through the
  ingress controller. It would need public DNS for a nip.io name, and it
  would have to trust the Exposure's certificate. Its CA bundle setting is
  not used by the operator, so a private CA or the controller's
  self-signed certificate would break store management. Every app in the
  cluster would also go through the ingress controller.
- **An Exposed endpoint per bucket StorageClass.** Rook has no such
  parameter: a bucket StorageClass names only the store. It would need a
  controller, and Cairn is not one.

## Consequences

- A user who sees only their own namespace gets the Exposed endpoint from an
  administrator, not from Kubernetes.
- `hosting.dnsNames` is touched for virtual-host style buckets, by "Add",
  and by Expose or a host change when a set list lacks the host.
  When it is set, RGW refuses any host not listed. Virtual-host style lists
  the Exposure's host and the Service's in-cluster names. "Add" lists the
  hosts of an Exposure of any kind that a set list lacks, and nothing else:
  it never sets a list that is not set. Expose and a host change (with
  virtual-host style off) list their new host the same way, in a preview
  before the Ingress's, so RGW never refuses the host they start serving.
