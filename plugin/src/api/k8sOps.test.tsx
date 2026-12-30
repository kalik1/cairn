import { act, renderHook } from '@testing-library/react';
import { useKGet } from './k8sOps';

/* What each GET answers next: an object, or an Error (a failed poll). */
const api: { answer: any } = { answer: null };
vi.mock('./client', async orig => ({
  ...((await orig()) as object),
  kget: async () => {
    if (api.answer instanceof Error) throw api.answer;
    return api.answer;
  },
}));

const failure = (status: number, message: string) => Object.assign(new Error(message), { status });
const CONFIG = { metadata: { name: 'k4all-cluster-config' } };

describe('a polled read (useKGet)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    api.answer = CONFIG;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Mounts the poll with a first good answer; `poll` lets the next one answer. */
  async function polled() {
    const { result } = renderHook(() => useKGet('/apis/example/v1/things/a', 1000));
    await act(() => vi.advanceTimersByTimeAsync(0));
    const poll = async (answer: any) => {
      api.answer = answer;
      await act(() => vi.advanceTimersByTimeAsync(1000));
      return result.current;
    };
    return { result, poll };
  }

  it('keeps the last data through one failed poll, every time a good one came between', async () => {
    const { result, poll } = await polled();
    expect(result.current).toMatchObject({ data: CONFIG, error: null });
    for (let i = 0; i < 2; i++) {
      expect(await poll(failure(503, 'unavailable'))).toMatchObject({ data: CONFIG, error: null });
      expect(await poll(CONFIG)).toMatchObject({ data: CONFIG, error: null });
    }
  });

  it('is an error without data once the read keeps failing', async () => {
    const { poll } = await polled();
    await poll(failure(503, 'unavailable'));
    expect(await poll(failure(503, 'unavailable'))).toMatchObject({ data: null, error: 'unavailable', loaded: true });
    expect(await poll(CONFIG)).toMatchObject({ data: CONFIG, error: null });
  });

  it('is an error at once when nothing was read before', async () => {
    api.answer = failure(503, 'unavailable');
    const { result } = await polled();
    expect(result.current).toMatchObject({ data: null, error: 'unavailable', loaded: true });
  });

  it('drops the data at once when the object is gone or no longer allowed', async () => {
    const { poll } = await polled();
    expect(await poll(failure(404, 'not found'))).toMatchObject({ data: null, missing: true });
    await poll(CONFIG);
    expect(await poll(failure(403, 'forbidden'))).toMatchObject({ data: null, forbidden: true });
  });
});
