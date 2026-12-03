import { useEffect, useState } from 'react';

export default function Filters({
  value,
  onChange,
  options,
  actions,
  showStatus = true,
  showConsent = true,
  // Optional name autocomplete: the parent supplies matches for what is typed
  // and handles a pick. Screens that pass nothing get the plain search box.
  suggestions = [],
  onPickSuggestion,
}) {
  const [search, setSearch] = useState(value.q || '');
  const [picked, setPicked] = useState(false);

  useEffect(() => {
    setSearch(value.q || '');
  }, [value.q]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (search !== (value.q || '')) onChange({ q: search });
    }, 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const set = (key) => (event) => onChange({ [key]: event.target.value });
  // `sort` always has a value, so it must not count as an active filter.
  const dirty = Object.entries(value).some(
    ([key, entry]) => key !== 'sort' && entry !== '' && entry !== undefined,
  );

  return (
    <div className="filters">
      <div className="field grow suggest-field">
        <label htmlFor="filter-search">Search</label>
        <input
          id="filter-search"
          className="input"
          placeholder="Student, father, phone or school"
          autoComplete="off"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPicked(false);
          }}
        />
        {onPickSuggestion && !picked && suggestions.length > 0 && (
          <ul className="suggest-list" role="listbox" aria-label="Matching contacts">
            {suggestions.map((student) => (
              <li key={student.id}>
                <button
                  type="button"
                  className="suggest-item"
                  onClick={() => {
                    setPicked(true);
                    onPickSuggestion(student);
                  }}
                >
                  <span className="suggest-name">{student.student_name}</span>
                  <span className="suggest-meta">
                    {[student.class_name, student.school_name].filter(Boolean).join(' · ') || 'No class'}
                  </span>
                  <span className="suggest-phone mono">{student.contact_number}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="field">
        <label htmlFor="filter-class">Class</label>
        <select id="filter-class" className="input" value={value.class_name || ''} onChange={set('class_name')}>
          <option value="">All classes</option>
          {options.classes.map((option) => (
            <option key={option.value} value={option.value}>
              {option.value} ({option.count})
            </option>
          ))}
        </select>
      </div>

      <div className="field">
        <label htmlFor="filter-school">School</label>
        <select id="filter-school" className="input" value={value.school_name || ''} onChange={set('school_name')}>
          <option value="">All schools</option>
          {options.schools.map((option) => (
            <option key={option.value} value={option.value}>
              {option.value} ({option.count})
            </option>
          ))}
        </select>
      </div>

      <div className="field">
        <label htmlFor="filter-from">From</label>
        <input id="filter-from" type="date" className="input" value={value.from || ''} onChange={set('from')} />
      </div>

      <div className="field">
        <label htmlFor="filter-to">To</label>
        <input id="filter-to" type="date" className="input" value={value.to || ''} onChange={set('to')} />
      </div>

      {showConsent && (
        <div className="field">
          <label htmlFor="filter-opted">Consent</label>
          <select id="filter-opted" className="input" value={value.opted_out || ''} onChange={set('opted_out')}>
            <option value="">Everyone</option>
            <option value="no">Subscribed</option>
            <option value="yes">Opted out</option>
          </select>
        </div>
      )}

      {showStatus && (
        <div className="field">
          <label htmlFor="filter-status">Last message</label>
          <select id="filter-status" className="input" value={value.last_status || ''} onChange={set('last_status')}>
            <option value="">Any</option>
            <option value="sent">Sent</option>
            <option value="delivered">Delivered</option>
            <option value="failed">Failed</option>
          </select>
        </div>
      )}

      <div className="filters-actions">
        {dirty && (
          <button
            type="button"
            className="btn ghost"
            onClick={() =>
              onChange({
                q: '',
                class_name: '',
                school_name: '',
                from: '',
                to: '',
                last_status: '',
                opted_out: '',
              })
            }
          >
            Reset
          </button>
        )}
        {actions}
      </div>
    </div>
  );
}
