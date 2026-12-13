/*
 * The Exposed endpoint on the store band: every Exposure of the store
 * (Cairn's, made by hand, shared) with its kind and Exposed endpoints,
 * Change and Remove on those Cairn may edit, the stale nip.io host warning
 * with "Update host", and Expose while Cairn has not exposed the store.
 * The decisions are in src/model/exposure.ts.
 */

import { Icon } from '@iconify/react';
import Box from '@mui/material/Box';
import React from 'react';
import { ingressAttrs, removeExposure, useK4allIngress } from '../../api/exposureOps';
import { useKube } from '../../api/kube';
import { useCan } from '../../api/permissions';
import { exposeBlocker, Exposure, ExposureKind, K4allIngress, staleHost, storeExposures } from '../../model/exposure';
import { Obj } from '../../model/types';
import { Action } from '../../ui/kit';
import { STATE } from '../../ui/tokens';
import { useTokens } from '../../ui/useTokens';
import { openChangeExposure, openExpose } from './objDialogs';

/** On the dark band: light text in both themes, readable when disabled. */
const BAND_ACTION = {
  color: '#E8EEF1',
  borderColor: 'rgba(232,238,241,0.35)',
  '&:hover': { borderColor: '#E8EEF1', background: 'rgba(255,255,255,0.06)' },
  '&.Mui-disabled': { color: 'rgba(232,238,241,0.4)', borderColor: 'rgba(232,238,241,0.15)' },
};

const KIND_TEXT: Record<ExposureKind, string> = {
  cairn: "Cairn's Exposure",
  handMade: 'Made by hand',
  shared: 'Shared with other Services: read-only',
};

/** The store's Exposures, and Expose while Cairn has not exposed it. */
export function StoreExposures({ store, deleting }: { store: Obj; deleting: boolean }) {
  const kube = useKube();
  const t = useTokens();
  const k4all = useK4allIngress();
  const ns = store.metadata.namespace ?? kube.ns;
  const canCreate = useCan(ingressAttrs('create', ns));
  const canPatch = useCan(ingressAttrs('patch', ns));
  const canDelete = useCan(ingressAttrs('delete', ns));
  const list = kube.ingresses;
  if (list.forbidden) return <Box sx={{ color: t.basaltMuted }}>Unknown: your role does not allow listing Ingresses in {ns}</Box>;
  if (!list.loaded) return <Box sx={{ color: t.basaltMuted }}>Reading Ingresses…</Box>;
  const exposures = storeExposures(store, list.items);
  const why = (ok: boolean, verb: string) =>
    deleting ? 'Rook is deleting it' : ok ? null : `Your role does not allow ${verb} Ingresses in ${ns}: it takes cairn-admin there`;
  return (
    <Box sx={{ display: 'grid', gap: 1.5 }}>
      {exposures.map(x => (
        <ExposureRow key={x.ingress.metadata.name} store={store} x={x} k4all={k4all} changeReason={why(canPatch, 'changing')} removeReason={why(canDelete, 'deleting')} />
      ))}
      {!exposures.some(x => x.kind === 'cairn') && (
        <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
          <Box component="span" sx={{ color: t.basaltMuted }}>
            Cairn has not exposed it
          </Box>
          <Action icon="mdi:earth" onClick={() => openExpose(store)} reason={why(canCreate, 'creating') ?? exposeBlocker(store, list.items)} sx={BAND_ACTION}>
            Expose
          </Action>
        </Box>
      )}
    </Box>
  );
}

function ExposureRow({
  store,
  x,
  k4all,
  changeReason,
  removeReason,
}: {
  store: Obj;
  x: Exposure;
  k4all: K4allIngress;
  changeReason: string | null;
  removeReason: string | null;
}) {
  const t = useTokens();
  const editable = x.kind !== 'shared';
  const stale = staleHost(x, store.metadata.name, k4all);
  return (
    <Box sx={{ display: 'grid', gap: 0.5, minWidth: 0 }}>
      <Box sx={{ fontFamily: t.font.mono, overflowWrap: 'anywhere' }}>
        {x.endpoints.length ? x.endpoints.join(', ') : <Box component="span" sx={{ color: t.basaltMuted }}>No address reported yet</Box>}
      </Box>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5, color: t.basaltMuted }}>
        <span>
          {KIND_TEXT[x.kind]}, Ingress {x.ingress.metadata.name}
          {x.className ? `, class ${x.className}` : ''}
        </span>
        {editable && (
          <>
            <Action icon="mdi:pencil-outline" onClick={() => openChangeExposure(store, x)} reason={changeReason} sx={BAND_ACTION}>
              Change
            </Action>
            <Action icon="mdi:delete-outline" onClick={() => removeExposure(store, x)} reason={removeReason} sx={BAND_ACTION}>
              Remove
            </Action>
          </>
        )}
      </Box>
      {stale && (
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5, color: STATE.warn }}>
          <Icon icon="mdi:alert-outline" width={16} style={{ flex: 'none' }} />
          <Box component="span" sx={{ flex: '1 1 16rem', minWidth: 0 }}>
            {stale.text}
          </Box>
          {editable && (
            <Action icon="mdi:swap-horizontal" onClick={() => openChangeExposure(store, x, stale.host)} reason={changeReason} sx={BAND_ACTION}>
              Update host
            </Action>
          )}
        </Box>
      )}
    </Box>
  );
}
