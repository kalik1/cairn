/*
 * The Expose fields: the IngressClass, the host, the TLS certificate,
 * virtual-host style buckets and the extra annotations of an object store's
 * Exposure, with the problems, warnings and notes the model returns. Controlled and
 * without reads of its own: the dialog around it keeps the form and the
 * cluster context (src/api/exposureOps.ts useExposureContext), so the same
 * fields serve the Expose dialog, the Change dialog and the create-store
 * form.
 */

import { Icon } from '@iconify/react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import React from 'react';
import { AnnotationRow, DOTTED_BUCKETS_NOTE, ExposureForm, ExposureView, tlsKey } from '../../model/exposure';
import { Notice } from '../../ui/kit';
import { useTokens } from '../../ui/useTokens';
import { Check, Choice, Field, Row } from '../cephfs/formkit';

export function ExposeFields({
  form,
  view,
  onChange,
  showProblems,
  virtualHostReason,
}: {
  form: ExposureForm;
  /** exposureView(form, context), computed by the owner, which submits view.choice. */
  view: ExposureView;
  onChange: (f: ExposureForm) => void;
  /** Show every problem (after a first submit); before, only those of a typed host. */
  showProblems: boolean;
  /** Why the virtual-host option cannot be changed (an access review on the store), or null. */
  virtualHostReason?: string | null;
}) {
  const t = useTokens();
  const { choice, problems } = view;
  const prefilled = form.host === null && !!choice.host;
  return (
    <Box sx={{ display: 'grid', gap: 1.5 }}>
      <Row>
        <Choice
          label="IngressClass"
          value={choice.className}
          onChange={className => onChange({ ...form, className })}
          options={[
            // Change of an Ingress that names no class: keep it so.
            ...(!choice.className && !problems.className ? [{ value: '', label: <span>None named: the default class serves it</span> }] : []),
            ...view.classes.map(c => ({
              value: c.name,
              label: (
                <span>
                  {c.name}
                  <Box component="span" sx={{ ml: 1, color: t.muted, fontSize: 12.5 }}>
                    {c.controller}
                    {c.isDefault ? ', the default' : ''}
                  </Box>
                </span>
              ),
            })),
          ]}
          problem={showProblems || !view.classes.length ? problems.className : null}
          help="The ingress controller that serves the host"
        />
        <Field
          label="Host"
          name="exposure-host"
          value={form.host ?? choice.host}
          onChange={host => onChange({ ...form, host })}
          problem={showProblems || form.host !== null ? problems.host : null}
          help={prefilled ? "Under k4all's ingress domain, which leads to its ingress controller" : `A name your DNS points at the ingress controller, such as ${view.placeholder}`}
          placeholder={view.placeholder}
          mono
        />
      </Row>
      <Choice
        label="TLS certificate"
        value={tlsKey(choice.tls)}
        onChange={k => onChange({ ...form, tls: view.tls.find(o => tlsKey(o.tls) === k)?.tls ?? null })}
        options={view.tls.map(o => ({
          value: tlsKey(o.tls),
          label: (
            <span>
              {o.label}
              {o.detail && (
                <Box component="span" sx={{ ml: 1, color: t.muted, fontSize: 12.5 }}>
                  {o.detail}
                </Box>
              )}
            </span>
          ),
        }))}
        problem={problems.tls}
        help={view.tlsHelp}
      />
      <Check
        label="Virtual-host style buckets"
        name="exposure-virtual-host"
        checked={choice.virtualHost}
        onChange={virtualHost => onChange({ ...form, virtualHost })}
        disabled={!!virtualHostReason}
        help={`${
          virtualHostReason
            ? `${virtualHostReason}.`
            : `Buckets also answer as <bucket>.${choice.host || '<host>'}: a second rule for *.<host> on the Ingress, and the host with the Service's in-cluster names in the store's accepted host names (hosting.dnsNames). RGW then refuses hosts not listed, and every change to that list restarts the gateways.`
        } ${DOTTED_BUCKETS_NOTE}`}
      />
      {view.warnings.map(w => (
        <Notice key={w} tone="warn">
          {w}
        </Notice>
      ))}
      {view.notes.map(n => (
        <Notice key={n}>{n}</Notice>
      ))}
      <Annotations rows={form.annotations ?? []} problems={problems.annotations} showProblems={showProblems} onChange={annotations => onChange({ ...form, annotations })} />
    </Box>
  );
}

/** The extra annotations: rows of key and value. */
function Annotations({
  rows,
  problems,
  showProblems,
  onChange,
}: {
  rows: AnnotationRow[];
  problems?: Record<number, string>;
  showProblems: boolean;
  onChange: (rows: AnnotationRow[]) => void;
}) {
  const t = useTokens();
  const set = (i: number, r: Partial<AnnotationRow>) => onChange(rows.map((x, j) => (j === i ? { ...x, ...r } : x)));
  return (
    <Box sx={{ display: 'grid', gap: 1 }}>
      <Box>
        <Box sx={{ fontSize: 13.5, fontWeight: 600 }}>Annotations</Box>
        <Box sx={{ fontSize: 12.5, color: t.muted }}>
          For controller features Cairn does not set, such as a Traefik middleware. The TLS certificate sets cert-manager's issuer annotation. On the same key your value wins over Cairn's.
        </Box>
      </Box>
      {rows.map((r, i) => (
        <Box key={i} sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'minmax(0, 1.2fr) minmax(0, 1fr) auto' }, alignItems: 'start' }}>
          <Field
            label="Key"
            name={`exposure-annotation-key-${i}`}
            value={r.key}
            onChange={key => set(i, { key })}
            problem={showProblems || r.key.trim() ? problems?.[i] : null}
            placeholder="traefik.ingress.kubernetes.io/router.middlewares"
            mono
          />
          <Field label="Value" name={`exposure-annotation-value-${i}`} value={r.value} onChange={value => set(i, { value })} mono />
          <Box sx={{ pt: 0.5 }}>
            <IconButton aria-label={`Remove annotation ${r.key}`} onClick={() => onChange(rows.filter((_, j) => j !== i))} size="small">
              <Icon icon="mdi:close" width={18} />
            </IconButton>
          </Box>
        </Box>
      ))}
      <Box>
        <Button size="small" startIcon={<Icon icon="mdi:plus" width={16} />} onClick={() => onChange([...rows, { key: '', value: '' }])} sx={{ textTransform: 'none' }}>
          Add annotation
        </Button>
      </Box>
    </Box>
  );
}
