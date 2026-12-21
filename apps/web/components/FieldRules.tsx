'use client';

import { useEffect } from 'react';
import { checkValue, MAX_LEN, RuleName, ruleFromLabel, UPPER } from '@/lib/validators';

/**
 * Adds format checks to every form box without changing each screen:
 * - finds the rule from the box's data-rule or its label (GSTIN, PAN, IFSC, phone, pincode, HS code...)
 * - limits length, shows GSTIN/PAN in capitals, marks required boxes with *
 * - on leaving a box, shows the mistake under it and blocks Save until fixed
 * - shows the server's field errors under the matching box after Save
 */
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const SKIP_TYPES = new Set(['checkbox', 'radio', 'date', 'datetime-local', 'time', 'number', 'file', 'hidden', 'password', 'search', 'color', 'range']);

type Box = HTMLInputElement | HTMLTextAreaElement;

function labelText(el: Element): string {
  const label = el.closest('label');
  if (!label) return el.getAttribute('aria-label') ?? el.getAttribute('placeholder') ?? '';
  let t = '';
  label.childNodes.forEach((n) => { if (n.nodeType === Node.TEXT_NODE) t += n.textContent; else if (n instanceof HTMLElement && n.tagName === 'SPAN' && !n.classList.contains('req')) t += n.textContent; });
  return t.trim();
}

function ruleOf(el: Box): RuleName | 'email' | null {
  const explicit = el.dataset.rule;
  if (explicit === 'none') return null;
  if (explicit) return explicit as RuleName;
  if (el instanceof HTMLInputElement && el.type === 'email') return 'email';
  return ruleFromLabel(labelText(el));
}

function messageFor(el: Box): string | null {
  const rule = ruleOf(el);
  if (!rule || !el.value.trim()) return null;
  if (rule === 'email') return el.value.split(/[,;\s]+/).filter(Boolean).every((x) => EMAIL.test(x)) ? null : 'Email is not valid (separate more than one with commas)';
  return checkValue(rule, el.value);
}

function show(el: Box, msg: string | null, fromServer = false) {
  const holder = el.closest('label') ?? el.parentElement;
  let small = holder?.querySelector<HTMLElement>(':scope > small.field-error') ?? null;
  if (!msg) {
    small?.remove();
    el.removeAttribute('aria-invalid');
    el.setCustomValidity('');
    delete el.dataset.serverError;
    return;
  }
  if (!small && holder) {
    small = document.createElement('small');
    small.className = 'field-error';
    holder.appendChild(small);
  }
  if (small) small.textContent = msg;
  el.setAttribute('aria-invalid', 'true');
  if (fromServer) el.dataset.serverError = '1';
  else el.setCustomValidity(msg);
}

function prepare(root: ParentNode) {
  root.querySelectorAll<Box>('input:not([data-fr]), textarea:not([data-fr])').forEach((el) => {
    el.dataset.fr = '1';
    if (el instanceof HTMLInputElement && SKIP_TYPES.has(el.type)) return;
    const rule = ruleOf(el);
    if (rule && rule !== 'email') {
      const max = MAX_LEN[rule];
      if (max && (el.maxLength < 0 || el.maxLength > max + 4)) el.maxLength = max + 4; // room for spaces / +91
      if (UPPER.includes(rule)) el.classList.add('upper');
      if (rule === 'phone' || rule === 'pincodeIN' || rule === 'hsCode') el.inputMode = rule === 'phone' ? 'tel' : 'numeric';
    }
  });
  // * on required boxes whose label doesn't have one
  root.querySelectorAll<HTMLElement>('label').forEach((label) => {
    if (label.dataset.frReq) return;
    const box = label.querySelector('input[required], select[required], textarea[required]');
    if (!box) return;
    label.dataset.frReq = '1';
    if (/\*\s*$/.test(labelText(box))) return;
    const first = [...label.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
    if (!first) return;
    const star = document.createElement('span');
    star.className = 'req';
    star.textContent = ' *';
    first.after(star);
  });
}

/** "consignee.phone" -> the box named so, or the only box whose label matches "phone". */
function findBox(path: string): Box | null {
  const byName = document.querySelector<Box>(`[name="${CSS.escape(path)}"]`);
  if (byName) return byName;
  const last = path.split('.').pop() ?? '';
  const words = last.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  const hits = [...document.querySelectorAll<Box>('main input, main textarea, .modal input')].filter((el) => {
    const t = labelText(el).toLowerCase().replace(/\*/g, '').trim();
    return t === words || t.replace(/\./g, '') === words || (words.length > 3 && t.startsWith(words));
  });
  return hits.length === 1 ? hits[0] : null;
}

export default function FieldRules() {
  useEffect(() => {
    prepare(document);
    let t: ReturnType<typeof setTimeout> | null = null;
    const mo = new MutationObserver(() => {
      if (t) return;
      t = setTimeout(() => { t = null; prepare(document); }, 50);
    });
    mo.observe(document.body, { childList: true, subtree: true });

    const onLeave = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) || !el.dataset.fr) return;
      if (el instanceof HTMLInputElement && SKIP_TYPES.has(el.type)) return;
      show(el, messageFor(el));
    };
    const onInput = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
      if (el.dataset.serverError) show(el, null);
      if (el.getAttribute('aria-invalid')) show(el, messageFor(el));
    };
    const onServer = (e: Event) => {
      const errors = (e as CustomEvent<{ path: string; message: string }[]>).detail ?? [];
      let first: Box | null = null;
      for (const err of errors) {
        const box = err.path ? findBox(err.path) : null;
        if (box) { show(box, err.message, true); first = first ?? box; }
      }
      first?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
    document.addEventListener('focusout', onLeave);
    document.addEventListener('input', onInput);
    window.addEventListener('api-field-errors', onServer);
    return () => {
      mo.disconnect();
      document.removeEventListener('focusout', onLeave);
      document.removeEventListener('input', onInput);
      window.removeEventListener('api-field-errors', onServer);
    };
  }, []);
  return null;
}
