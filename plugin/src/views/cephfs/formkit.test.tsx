import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { DEFAULT_FS_FORM, fsFormProblems } from '../../model/cephfs';
import { DEFAULT_STORE_FORM, storeFormProblems } from '../../model/object';
import { NumField } from './formkit';

vi.mock('../../api/ceph', () => ({ useCeph: () => ({ core: { hosts: [] } }) }));

describe('a number field', () => {
  const seen: number[] = [];
  function Form() {
    const [n, setN] = React.useState(3);
    seen.push(n);
    return <NumField label="Replicas" value={n} onChange={setN} />;
  }
  const field = () => screen.getByLabelText('Replicas') as HTMLInputElement;
  const type = (value: string) => fireEvent.change(field(), { target: { value } });

  it('is empty once cleared, and takes the number typed next', () => {
    render(<Form />);
    expect(field().value).toBe('3');
    type('');
    expect(field().value).toBe('');
    expect(seen[seen.length - 1]).toBeNaN();
    type('1');
    expect(field().value).toBe('1');
    expect(seen[seen.length - 1]).toBe(1);
  });

  it('keeps text that is no number, for the user to correct', () => {
    render(<Form />);
    type('2x');
    expect(field().value).toBe('2x');
    expect(seen[seen.length - 1]).toBeNaN();
  });
});

describe('an empty number field', () => {
  it('is refused in words by the file system form', () => {
    const ok = { ...DEFAULT_FS_FORM, name: 'test-fs' };
    const none = new Set<string>();
    expect(fsFormProblems({ ...ok, metadataSize: NaN }, none).metadataSize).toBe('Between 1 and 7 replicas.');
    expect(fsFormProblems({ ...ok, activeCount: NaN }, none).activeCount).toBe('Between 1 and 50 active MDS.');
    expect(fsFormProblems({ ...ok, dataPools: [{ name: 'd', size: NaN }] }, none).pool0).toBe('Between 1 and 7 replicas.');
    expect(fsFormProblems({ ...ok, dataPools: [{ name: 'd', size: 3 }, { name: 'e', size: 3, ec: { k: NaN, m: 1 } }] }, none).pool1).toMatch(/at least 2 data/);
  });

  it('is refused in words by the object store form', () => {
    const ok = { ...DEFAULT_STORE_FORM, name: 'test-store' };
    const none = new Set<string>();
    expect(storeFormProblems({ ...ok, metadataSize: NaN }, none).metadataSize).toBe('Between 1 and 7 replicas.');
    expect(storeFormProblems({ ...ok, dataSize: NaN }, none).data).toBe('Between 1 and 7 replicas.');
    expect(storeFormProblems({ ...ok, dataEc: { k: 2, m: NaN } }, none).data).toMatch(/at least 2 data/i);
    expect(storeFormProblems({ ...ok, port: NaN }, none).port).toBe('A port between 1 and 65535.');
    expect(storeFormProblems({ ...ok, instances: NaN }, none).instances).toBe('Between 1 and 20 gateways.');
  });
});
