/*
 * The Exposed endpoint on the store band: every Exposure of the store
 * (Cairn's, made by hand, shared) with its kind, Exposed endpoints and
 * certificate (the state of cert-manager's Certificate for an issuer),
 * virtual-host style buckets, Change and Remove on those Cairn may edit, the stale nip.io host warning
 * with "Update host", the warning on hosts RGW refuses (the store's hosting.dnsNames is set
 * and does not list them) with "Add" on every kind, and Expose while the store owns no Ingress.
 * The decisions are in src/model/exposure.ts.
 */

import { Icon } from '@iconify/react';
import Box from '@mui/material/Box';
import React from 'react';
import { errorText } from '../../api/client';
import { addAcceptedHost, ingressAttrs, removeExposure, useCertificates, useK4allIngress } from '../../api/exposureOps';
import { readItems, useKube } from '../../api/kube';
import { rookAttrs, useCan } from '../../api/permissions';
import {
  certificateState,
  CertList,
  exposeBlocker,
  Exposure,
  ExposureKind,
  K4allIngress,
  ownedIngress,
  refusedHostWarning,
  staleHost,
  storeExposures,
} from '../../model/exposure';
import { Obj } from '../../model/types';
import { Action } from '../../ui/kit';
import { Mark } from '../../ui/Mark';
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

/** The store's Exposures, and Expose while the store owns no Ingress. */
export function StoreExposures({ store, deleting }: { store: Obj; deleting: boolean }) {
  const kube = useKube();
  const t = useTokens();
  const k4all = useK4allIngress();
  const ns = store.metadata.namespace ?? kube.ns;
  const canCreate = useCan(ingressAttrs('create', ns));
  const canPatch = useCan(ingressAttrs('patch', ns));
  const canDelete = useCan(ingressAttrs('delete', ns));
  // Add, and Remove of an Exposure with virtual-host style, change the store's accepted host names.
  const canPatchStore = useCan(rookAttrs('patch', 'cephobjectstores', ns));
  const list = kube.ingresses;
  const items = readItems(list);
  const exposures = items ? storeExposures(store, items) : [];
  // cert-manager's Certificates, read only while an Exposure has an issuer.
  const certificates = useCertificates(ns, exposures.some(x => x.tls.mode === 'issuer'));
  if (list.forbidden) return <Box sx={{ color: t.basaltMuted }}>Unknown: your role does not allow listing Ingresses in {ns}</Box>;
  if (!list.loaded) return <Box sx={{ color: t.basaltMuted }}>Reading Ingresses…</Box>;
  // An error is not "no Ingress": nothing is shown as exposed, and Expose is not offered.
  if (!items)
    return (
      <Box sx={{ color: t.basaltMuted }}>
        Unknown: Cairn could not read the Ingresses of {ns}: {errorText(list.error)}
      </Box>
    );
  // Expose only while the store owns no Ingress, whatever it routes to (a shared one included).
  const owned = ownedIngress(store, items);
  const why = (ok: boolean, verb: string) =>
    deleting ? 'Rook is deleting it' : ok ? null : `Your role does not allow ${verb} Ingresses in ${ns}: it takes cairn-admin there`;
  const addReason = deleting
    ? 'Rook is deleting it'
    : canPatchStore
    ? null
    : `Your role does not allow changing object stores in ${ns}: adding a host to the store's accepted host names takes cairn-editor`;
  return (
    <Box sx={{ display: 'grid', gap: 1.5 }}>
      {exposures.map(x => (
        <ExposureRow
          key={x.ingress.metadata.name}
          store={store}
          x={x}
          k4all={k4all}
          ingresses={items}
          certificates={certificates}
          changeReason={why(canPatch, 'changing')}
          addReason={addReason}
          onStoreChanged={kube.refresh}
          removeReason={
            why(canDelete, 'deleting') ??
            (x.virtualHost && !canPatchStore
              ? `Your role does not allow changing object stores in ${ns}: removing an Exposure with virtual-host style also changes the store's accepted host names, which takes cairn-editor`
              : null)
          }
        />
      ))}
      {!owned && (
        <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
          <Box component="span" sx={{ color: t.basaltMuted }}>
            Cairn has not exposed it
          </Box>
          <Action icon="mdi:earth" onClick={() => openExpose(store)} reason={why(canCreate, 'creating') ?? exposeBlocker(store, items)} sx={BAND_ACTION}>
            Expose
          </Action>
        </Box>
      )}
      {owned && !exposures.some(x => x.ingress.metadata.name === owned.metadata.name) && (
        <Box sx={{ color: t.basaltMuted }}>
          The Ingress {owned.metadata.name}, which {store.metadata.name} owns, no longer routes to the store: it is no Exposure. Expose is offered again once it is removed.
        </Box>
      )}
    </Box>
  );
}

function ExposureRow({
  store,
  x,
  k4all,
  ingresses,
  certificates,
  changeReason,
  removeReason,
  addReason,
  onStoreChanged,
}: {
  store: Obj;
  x: Exposure;
  k4all: K4allIngress;
  /** The Ingresses of the store's namespace, for the hosts RGW refuses after Remove or Add. */
  ingresses: Obj[];
  certificates: CertList;
  changeReason: string | null;
  removeReason: string | null;
  /** Why Add (which patches the store, not the Ingress) is disabled, or null. */
  addReason: string | null;
  /** After a store preview is applied (Add, Remove with virtual-host style): the store list is polled, so the page reads it again. */
  onStoreChanged: () => void;
}) {
  const t = useTokens();
  const editable = x.kind !== 'shared';
  const stale = staleHost(x, store.metadata.name, k4all);
  const refused = refusedHostWarning(store, x);
  return (
    <Box sx={{ display: 'grid', gap: 0.5, minWidth: 0 }}>
      <Box sx={{ fontFamily: t.font.mono, overflowWrap: 'anywhere' }}>
        {x.endpoints.length ? x.endpoints.join(', ') : <Box component="span" sx={{ color: t.basaltMuted }}>No address reported yet</Box>}
      </Box>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5, color: t.basaltMuted }}>
        <span>
          {KIND_TEXT[x.kind]}, Ingress {x.ingress.metadata.name}
          {x.className ? `, class ${x.className}` : ''}
          {x.virtualHost ? `, buckets also as <bucket>.${x.host}` : ''}
        </span>
        {editable && (
          <>
            <Action icon="mdi:pencil-outline" onClick={() => openChangeExposure(store, x)} reason={changeReason} sx={BAND_ACTION}>
              Change
            </Action>
            <Action icon="mdi:delete-outline" onClick={() => removeExposure(store, x, ingresses, { onStoreChanged })} reason={removeReason} sx={BAND_ACTION}>
              Remove
            </Action>
          </>
        )}
      </Box>
      <CertificateLine x={x} certificates={certificates} />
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
      {refused && (
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5, color: STATE.warn }}>
          <Icon icon="mdi:alert-outline" width={16} style={{ flex: 'none' }} />
          <Box component="span" sx={{ flex: '1 1 16rem', minWidth: 0 }}>
            {refused}
          </Box>
          <Action icon="mdi:plus" onClick={() => addAcceptedHost(store, x, ingresses, { onStoreChanged })} reason={addReason} sx={BAND_ACTION}>
            Add
          </Action>
        </Box>
      )}
    </Box>
  );
}

/** Where https:// gets its certificate; with an issuer, the state of cert-manager's Certificate. Nothing for the controller's own. */
function CertificateLine({ x, certificates }: { x: Exposure; certificates: CertList }) {
  const t = useTokens();
  const c = certificateState(x, certificates);
  if (x.tls.mode === 'controller') return null;
  const from = x.tls.mode === 'issuer' ? `Certificate from the ${x.tls.issuer.kind} ${x.tls.issuer.name}` : `Certificate in the Secret ${x.tls.secretName}, not from cert-manager`;
  return (
    <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'baseline', flexWrap: 'wrap', fontSize: 12.5, color: t.basaltMuted }}>
      <span>{from}</span>
      {c?.state === 'ready' && (
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, color: '#E8EEF1' }}>
          <Mark tone="ok" size={8} />
          ready{c.notAfter ? `, valid until ${c.notAfter.slice(0, 10)}` : ''}
        </Box>
      )}
      {c?.state === 'waiting' && (
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'baseline', gap: 0.75, color: c.failed ? STATE.warn : '#E8EEF1', minWidth: 0 }}>
          <Mark tone={c.failed ? 'warn' : 'move'} size={8} />
          <span>waiting: {c.reason}</span>
        </Box>
      )}
      {c?.state === 'unknown' && <span>{c.reason}</span>}
    </Box>
  );
}
