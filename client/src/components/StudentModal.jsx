import { useState } from 'react';
import { api } from '../lib/api.js';

const EMPTY = {
  student_name: '',
  father_name: '',
  dob: '',
  class_name: '',
  father_occupation: '',
  contact_number: '',
  school_name: '',
  address: '',
  remarks: '',
  consent: true,
  opted_out: false,
};

export default function StudentModal({ student, onClose, onSaved }) {
  const [form, setForm] = useState({ ...EMPTY, ...(student || {}) });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const update = (key) => (event) => {
    const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        student_name: form.student_name,
        father_name: form.father_name,
        dob: form.dob,
        class_name: form.class_name,
        father_occupation: form.father_occupation,
        contact_number: form.contact_number,
        school_name: form.school_name,
        address: form.address,
        remarks: form.remarks,
        consent: Boolean(form.consent),
        opted_out: Boolean(form.opted_out),
        source: 'dashboard',
      };
      const result = student?.id
        ? await api(`/students/${student.id}`, { method: 'PUT', body: payload })
        : await api('/students', { method: 'POST', body: payload });
      onSaved?.(result.student);
      onClose?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <form className="modal" onSubmit={submit}>
        <header className="modal-head">
          <div>
            <h2>{student?.id ? 'Edit student' : 'Add student'}</h2>
            <p className="muted">Contact details are used for messaging. Only use numbers with consent.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="m-student">Student name *</label>
            <input id="m-student" className="input" required value={form.student_name} onChange={update('student_name')} />
          </div>
          <div className="field">
            <label htmlFor="m-father">Father name</label>
            <input id="m-father" className="input" value={form.father_name} onChange={update('father_name')} />
          </div>
          <div className="field">
            <label htmlFor="m-dob">Date of birth</label>
            <input id="m-dob" type="date" className="input" value={String(form.dob || '').slice(0, 10)} onChange={update('dob')} />
          </div>
          <div className="field">
            <label htmlFor="m-class">Class</label>
            <input id="m-class" className="input" placeholder="e.g. 7-B" value={form.class_name} onChange={update('class_name')} />
          </div>
          <div className="field">
            <label htmlFor="m-occ">Father occupation</label>
            <input id="m-occ" className="input" value={form.father_occupation} onChange={update('father_occupation')} />
          </div>
          <div className="field">
            <label htmlFor="m-phone">Contact number *</label>
            <input
              id="m-phone"
              className="input"
              required
              placeholder="10-digit mobile"
              value={form.contact_number}
              onChange={update('contact_number')}
            />
          </div>
          <div className="field">
            <label htmlFor="m-school">School name</label>
            <input id="m-school" className="input" value={form.school_name} onChange={update('school_name')} />
          </div>
          <div className="field full">
            <label htmlFor="m-address">Address</label>
            <textarea id="m-address" className="input" rows={2} value={form.address} onChange={update('address')} />
          </div>
          <div className="field full">
            <label htmlFor="m-remarks">Remarks</label>
            <textarea id="m-remarks" className="input" rows={2} value={form.remarks} onChange={update('remarks')} />
          </div>
        </div>

        <div className="toggle-row">
          <label className="check">
            <input type="checkbox" checked={Boolean(form.consent)} onChange={update('consent')} />
            Consent to receive messages
          </label>
          <label className="check">
            <input type="checkbox" checked={Boolean(form.opted_out)} onChange={update('opted_out')} />
            Opted out
          </label>
        </div>

        {error && <div className="alert error">{error}</div>}

        <footer className="modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save student'}
          </button>
        </footer>
      </form>
    </div>
  );
}
