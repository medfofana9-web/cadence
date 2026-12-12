// Solar coordinates and hour angles following https://praytimes.org/docs/calculation
const names = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];
const rad = Math.PI / 180, minute = 60000;
const defaults = { lat: 39.7684, lon: -86.1581, early: 0, hanafi: false, mwl: false, enabled: false, selected: names };
const key = 'fof.prayers.v1';
const clock = at => new Date(at).toLocaleTimeString('en-US', { hour:'numeric', minute:'2-digit' });
export function preferences() {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(key)) }; }
  catch { return defaults; }
}

export function times(date, p = defaults) {
  // Pick the solar day nearest local noon, including across the date line.
  const local = new Date(date);
  local.setHours(12,0,0,0);
  const transit = (Math.round(local / 86400000 - .5 + p.lon / 360) + .5 - p.lon / 360) * 86400000;
  return names.map((name, i) => {
    let at = transit;
    for (let pass = 0; pass < 3; pass++) {
      const days = at / 86400000 - 10957.5;
      const anomaly = (357.529 + .98560028 * days) * rad;
      const mean = (280.459 + .98564736 * days) * rad;
      const longitude = mean + rad * (1.915 * Math.sin(anomaly) + .02 * Math.sin(2 * anomaly));
      const tilt = (23.439 - .00000036 * days) * rad;
      const diff = mean - Math.atan2(Math.cos(tilt)*Math.sin(longitude), Math.cos(longitude));
      const noon = transit - Math.atan2(Math.sin(diff), Math.cos(diff)) / rad * 4 * minute;
      if (i === 1) { at = noon + minute; continue; }
      const dec = Math.asin(Math.sin(tilt)*Math.sin(longitude)), lat = p.lat * rad;
      const altitude = i === 2 ? Math.atan(1 / ((p.hanafi ? 2 : 1) + Math.tan(Math.abs(lat-dec))))
        : rad * (i === 3 ? -.833 : p.mwl ? (i === 0 ? -18 : -17) : -15);
      const angle = Math.acos((Math.sin(altitude)-Math.sin(lat)*Math.sin(dec))/(Math.cos(lat)*Math.cos(dec)));
      at = noon + (i === 0 ? -1 : 1) * angle / rad * 4 * minute;
    }
    return { name, at: Number.isFinite(at) ? Math.ceil(at / minute)*minute : null };
  });
}

export function alerts(p, now = Date.now()) {
  if (!p.enabled) return [];
  const list = [], day = new Date(now);
  day.setHours(12,0,0,0);
  for (let i=0; i<31; i++, day.setDate(day.getDate()+1)) {
    for (const {name, at} of times(day,p)) {
      const when = at - p.early*minute;
      if (at && when > now && p.selected.includes(name)) list.push({
        at: when, title: p.early ? name+' in '+p.early+' minutes' : 'Time for '+name,
        body: name+' · '+clock(at), route:'settings/prayers'
      });
    }
  }
  return list;
}

export function summary() {
  const p = preferences(), now = new Date(), tomorrow = new Date(now);
  tomorrow.setDate(now.getDate()+1);
  const next = [...times(now,p), ...times(tomorrow,p)].find(t => t.at > now);
  return '<a class="pr-next" href="#/settings/prayers"><b>Prayer reminders</b><span data-next-prayer>'+
    (next ? next.name+' · '+clock(next.at) : 'View times')+'</span> ›</a>';
}

export function panel(native) {
  const p = preferences(), today = times(new Date(),p), next = today.find(t => t.at > Date.now());
  const check = (id, label, on, value='') => '<label class="pr-check"><input type="checkbox" name="'+id+'" value="'+value+'" '+(on?'checked':'')+'>'+label+'</label>';
  const choice = (id, title, options, current) => '<label class="pr-choice">'+title+'<select name="'+id+'">'+options.map(([v,l])=>'<option value="'+v+'" '+(v===current?'selected':'')+'>'+l+'</option>').join('')+'</select></label>';
  return `<form id="prayer-form">
    <h2>Prayer reminders</h2>
    <p>${native?'iPhone alerts refresh when you open Fof Music. Open weekly to keep them going.':'In-app alerts appear while Fof Music is open and visible. Use the iPhone app for lock screen alerts.'}</p>
    ${check('enabled','Remind me on this device',p.enabled)}
    <div class="pr-list"><p>Today · ${p.lat===defaults.lat && p.lon===defaults.lon?'Indianapolis':'Custom location'} · ${Intl.DateTimeFormat().resolvedOptions().timeZone}</p>
    ${today.map(t=>`<div class="pr-line ${next===t?'pr-active':''}">${check('selected',t.name,p.selected.includes(t.name),t.name)}<b>${t.at?clock(t.at):'Unavailable'}</b></div>`).join('')}</div>
    ${choice('early','Notify me',[[0,'At prayer time'],[5,'5 min before'],[10,'10 min before'],[15,'15 min before'],[30,'30 min before']],p.early)}
    ${choice('mwl','Method',[[false,'ISNA · 15° / 15°'],[true,'Muslim World League · 18° / 17°']],p.mwl)}
    ${choice('hanafi','Asr',[[false,'Standard'],[true,'Hanafi']],p.hanafi)}
    <details><summary>Location</summary><p>Use local coordinates and your device’s time zone. West and south are negative. Saved only on this device.</p>
    <div class="pr-coords">${['lat','lon'].map((k,i)=>`<label>${i?'Longitude':'Latitude'}<input name="${k}" type="number" step="any" required min="-${i?180:89}" max="${i?180:89}" value="${p[k]}"></label>`).join('')}</div>
    <button type="button" id="pr-indy">Use Indianapolis</button></details>
    <p>Times update after saving. Check against your mosque’s timetable. Unavailable times are skipped.</p>
    <button class="btn primary" type="submit">Save reminders</button>
    <p role="status" id="pr-status"></p></form>`;
}

export function connect({ native, schedule, render, toast }) {
  document.addEventListener('click', e => {
    if (e.target.id !== 'pr-indy') return;
    for (const k of ['lat','lon']) e.target.form.elements[k].value = defaults[k];
  });
  document.addEventListener('submit', async e => {
    if (e.target.id !== 'prayer-form') return;
    e.preventDefault();
    const data = new FormData(e.target);
    const p = { enabled:data.has('enabled'), selected:data.getAll('selected'), early:Number(data.get('early')),
      lat:Number(data.get('lat')), lon:Number(data.get('lon')), mwl:data.get('mwl')==='true', hanafi:data.get('hanafi')==='true' };
    if (p.enabled && !p.selected.length) return toast('Select a prayer or turn reminders off');
    try { localStorage.setItem(key,JSON.stringify(p)); } catch { return toast('Could not save reminders on this device'); }
    render();
    let message = p.enabled ? 'In-app reminders on' : 'Prayer reminders off';
    if (native) {
      try {
        const r = await schedule();
        if (r?.denied && p.enabled) message = 'Allow notifications in iPhone Settings, then save again';
        else if (p.enabled) message = r?.lastPrayer ? 'Alerts scheduled through '+new Date(r.lastPrayer).toLocaleString() : 'No upcoming prayer alerts available';
      } catch { message = 'Settings saved. Could not update iPhone alerts. Try saving again.'; }
    } else if (p.enabled && !alerts(p).length) message = 'No upcoming prayer alerts available';
    const status = document.getElementById('pr-status');
    if (status) status.textContent = message;
    toast(message);
  });
  let last = 0, refreshed = Date.now();
  function tick() {
    if (document.hidden) return;
    const now = Date.now(), p = preferences();
    if (native && p.enabled && now-refreshed >= 86400000) {
      refreshed = now;
      schedule().catch(()=>toast('Check your prayer reminders in Settings'));
    }
    if (p.enabled) {
      for (const t of times(new Date(now+p.early*minute),p)) {
        const due = t.at-p.early*minute;
        if (due>last && now>=due && now-due<minute && p.selected.includes(t.name)) {
          toast(p.early ? t.name+' in '+p.early+' minutes' : 'Time for '+t.name);
          last = due;
        }
      }
    }
    const el = document.querySelector('[data-next-prayer]');
    if (el) el.parentElement.outerHTML = summary();
  }
  setInterval(tick, 15000);
  document.addEventListener('visibilitychange',tick);
}
