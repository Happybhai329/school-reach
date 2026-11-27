import { useState } from 'react';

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
  website: '',
};

export default function PublicForm() {
  const [form, setForm] = useState(EMPTY);
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');

  const update = (key) => (event) => {
    const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const submit = async (event) => {
    event.preventDefault();
    setError('');

    if (!form.consent) {
      setError('Please confirm you are happy to receive messages from the school.');
      return;
    }

    setStatus('sending');
    try {
      const response = await fetch('/api/students', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not submit the form');
      setStatus('done');
    } catch (err) {
      setError(err.message);
      setStatus('idle');
    }
  };

  if (status === 'done') {
    return (
      <div className="public">
        <div className="public-card narrow center">
          <div className="success-mark">✓</div>
          <h1>Details received</h1>
          <p className="muted">
            Thank you. Our admissions team will contact you on <strong>{form.contact_number}</strong>.
          </p>
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              setForm(EMPTY);
              setStatus('idle');
            }}
          >
            Submit another student
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="public">
      <div className="public-card">
        <header className="public-head">
          <span className="brand-mark">SR</span>
          <div>
            <h1>Student details</h1>
            <p className="muted">Fill this in once and we will keep you updated about admissions and events.</p>
          </div>
        </header>

        <form onSubmit={submit} className="public-form">
          <div className="form-grid">
            <div className="field">
              <label htmlFor="student_name">Student name *</label>
              <input id="student_name" className="input" required value={form.student_name} onChange={update('student_name')} />
            </div>
            <div className="field">
              <label htmlFor="father_name">Father name</label>
              <input id="father_name" className="input" value={form.father_name} onChange={update('father_name')} />
            </div>
            <div className="field">
              <label htmlFor="dob">Date of birth</label>
              <input id="dob" type="date" className="input" value={form.dob} onChange={update('dob')} />
            </div>
            <div className="field">
              <label htmlFor="class_name">Class</label>
              <input id="class_name" className="input" placeholder="e.g. 7-B" value={form.class_name} onChange={update('class_name')} />
            </div>
            <div className="field">
              <label htmlFor="father_occupation">Father occupation</label>
              <input id="father_occupation" className="input" value={form.father_occupation} onChange={update('father_occupation')} />
            </div>
            <div className="field">
              <label htmlFor="contact_number">Contact number *</label>
              <input
                id="contact_number"
                className="input"
                required
                inputMode="tel"
                placeholder="10-digit mobile"
                value={form.contact_number}
                onChange={update('contact_number')}
              />
            </div>
            <div className="field full">
              <label htmlFor="school_name">School name</label>
              <input id="school_name" className="input" value={form.school_name} onChange={update('school_name')} />
            </div>
            <div className="field full">
              <label htmlFor="address">Address</label>
              <textarea id="address" className="input" rows={2} value={form.address} onChange={update('address')} />
            </div>
            <div className="field full">
              <label htmlFor="remarks">Remarks</label>
              <textarea
                id="remarks"
                className="input"
                rows={2}
                placeholder="Anything we should know"
                value={form.remarks}
                onChange={update('remarks')}
              />
            </div>
          </div>

          <label className="check">
            <input type="checkbox" checked={form.consent} onChange={update('consent')} />
            I agree to receive admission updates and event messages from the school.
          </label>

          {/* Honeypot: hidden from people, filled by bots. */}
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={form.website}
            onChange={update('website')}
            className="hp"
            aria-label="Leave this field blank"
          />

          {error && <div className="alert error">{error}</div>}

          <button type="submit" className="btn primary block" disabled={status === 'sending'}>
            {status === 'sending' ? 'Submitting…' : 'Submit details'}
          </button>
        </form>
      </div>
    </div>
  );
}
