/*
 * The Expose fields: the IngressClass and the host of an object store's
 * Exposure, with the warnings and notes the model returns. Controlled and
 * without reads of its own: the dialog around it keeps the form and the
 * cluster context (src/api/exposureOps.ts useExposureContext), so the same
 * fields serve the Expose dialog, the Change dialog and the create-store
 * form.
 */

import Box from '@mui/material/Box';
import React from 'react';
import { ExposureForm, ExposureView } from '../../model/exposure';
import { Notice } from '../../ui/kit';
import { useTokens } from '../../ui/useTokens';
import { Choice, Field, Row } from '../cephfs/formkit';

export function ExposeFields({
  form,
  view,
  onChange,
  showProblems,
}: {
  form: ExposureForm;
  /** exposureView(form, context), computed by the owner, which submits view.choice. */
  view: ExposureView;
  onChange: (f: ExposureForm) => void;
  /** Show every problem (after a first submit); before, only those of a typed host. */
  showProblems: boolean;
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
          options={view.classes.map(c => ({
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
          }))}
          problem={showProblems || !view.classes.length ? problems.className : null}
          help="The ingress controller that serves the host"
        />
        <Field
          label="Host"
          name="exposure-host"
          value={form.host ?? choice.host}
          onChange={host => onChange({ ...form, host })}
          problem={showProblems || form.host !== null ? problems.host : null}
          help={prefilled ? 'nip.io resolves it to the ingress address by itself' : `A name your DNS points at the ingress controller, such as ${view.placeholder}`}
          placeholder={view.placeholder}
          mono
        />
      </Row>
      {view.warnings.map(w => (
        <Notice key={w} tone="warn">
          {w}
        </Notice>
      ))}
      {view.notes.map(n => (
        <Notice key={n}>{n}</Notice>
      ))}
    </Box>
  );
}
