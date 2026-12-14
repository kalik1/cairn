import { render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { Attrs } from '../../api/permissions';
import { ClaimsPanel } from './ObjectView';

/* The access reviews the panel asks, and what the role allows. */
const asked: Attrs[] = [];
const allowed = { create: true };
vi.mock('../../api/permissions', () => ({
  rookAttrs: (verb: string, resource: string, namespace?: string) => ({ verb, group: 'ceph.rook.io', resource, namespace }),
  useCan: (a: Attrs) => {
    asked.push(a);
    return a.resource !== 'objectbucketclaims' || a.verb !== 'create' || allowed.create;
  },
}));

const BUCKET_CLASS = { apiVersion: 'storage.k8s.io/v1', kind: 'StorageClass', metadata: { name: 'rook-ceph-bucket' }, provisioner: 'rook-ceph.ceph.rook.io/bucket' };
vi.mock('../../api/kube', () => ({ useKube: () => ({ ns: 'rook-ceph', storageClasses: { items: [BUCKET_CLASS] } }) }));

function show() {
  return render(
    <MemoryRouter>
      <ClaimsPanel claims={[]} />
    </MemoryRouter>
  );
}

const createClaim = () => screen.getByRole('button', { name: /Create claim/ }) as HTMLButtonElement;

describe('"Create claim" on the bucket claims panel', () => {
  beforeEach(() => {
    asked.length = 0;
  });

  it('is offered to a role that may create bucket claims', () => {
    allowed.create = true;
    show();
    expect(createClaim().disabled).toBe(false);
  });

  it('is disabled, with the reason, for a role that may not (a viewer): Validate would answer Forbidden', () => {
    allowed.create = false;
    show();
    expect(createClaim().disabled).toBe(true);
    expect(asked).toContainEqual({ verb: 'create', group: 'objectbucket.io', resource: 'objectbucketclaims' });
    expect(screen.getByLabelText('Your role does not allow creating bucket claims')).toBeTruthy();
  });
});
