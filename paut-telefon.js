(() => {
  'use strict';
  const key = 'anakbijak_paut_telefon_v1';
  const byId = id => document.getElementById(id);
  const panel = byId('paut-telefon');
  const status = byId('paut-status');
  const report = byId('paut-report');
  let link;
  try { link = JSON.parse(localStorage.getItem(key)); } catch { link = null; }
  let busy = false;
  let dirty = true;
  let lastAttempt = 0;
  let snapshot;
  let updated;
  let refreshAt = 0;

  function randomHex(bytes) {
    return Array.from(crypto.getRandomValues(new Uint8Array(bytes)),
      byte => byte.toString(16).padStart(2, '0')).join('');
  }

  function setLink(value) {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
    link = value;
    snapshot = null;
    report.hidden = true;
    refreshAt = 0;
    dirty = true;
  }

  function renderButtons() {
    byId('paut-start').hidden = !!link;
    byId('paut-join').hidden = !!link;
    byId('paut-stop').hidden = !link;
    byId('paut-refresh').hidden = !link;
    byId('paut-stop').textContent = link?.role === 'child' ? 'Putuskan perkongsian' : 'Keluarkan pautan';
    byId('paut-code-show').hidden = !link?.expires || link.paired || link.expires <= Date.now();
    byId('paut-code-value').textContent = byId('paut-code-show').hidden
      ? '' : link.code.toUpperCase().match(/.{4}/g).join('-');
  }

  async function api(action, credential, data, keepalive = false) {
    const response = await fetch('/api/paut/' + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      keepalive,
      body: JSON.stringify({ code: credential.code, token: credential.token, snapshot: data })
    });
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
    return result;
  }

  async function run(operation) {
    if (busy) return;
    busy = true;
    for (const element of panel.querySelectorAll('button')) element.disabled = true;
    try {
      await operation();
    } catch (error) {
      status.textContent = error.status ? error.message : 'Perkongsian belum dapat dihubungi. Cuba semula apabila telefon dalam talian.';
    } finally {
      busy = false;
      for (const element of panel.querySelectorAll('button')) element.disabled = false;
      renderButtons();
    }
  }

  function renderReport() {
    const today = snapshot.days.find(day => day[0] === snapshot.today) || ['', 0, 0, 0, false];
    const months = [...new Set([snapshot.today.slice(0, 7), ...snapshot.days.map(day => day[0].slice(0, 7))])].sort().reverse();
    const monthPicker = byId('paut-month');
    const previous = monthPicker.value;
    const format = new Intl.DateTimeFormat('ms-MY', { month: 'long', year: 'numeric' });
    monthPicker.replaceChildren(...months.map(month =>
      new Option(format.format(new Date(month + '-01T12:00:00')), month)));
    if (months.includes(previous)) monthPicker.value = previous;
    byId('paut-child-name').textContent = snapshot.label + ' · Tahun ' + snapshot.year;
    byId('paut-updated').textContent = 'Kemas kini terakhir: ' + new Date(updated).toLocaleString('ms-MY');
    byId('paut-missions').textContent =
      'Misi ' + snapshot.today + '\nSifir: ' + (today[4] ? 'Lulus' : 'Belum lulus') +
      '\nKuiz: ' + today[3] + '/' + snapshot.quizzesRequired +
      '\nJawapan betul: ' + today[2] + '/100' +
      '\nBonus bulanan: ' + snapshot.monthlyPlayed + '/' + snapshot.monthlyTotal + ' permainan';
    renderCalendar();
    report.hidden = false;
  }

  function renderCalendar() {
    const month = byId('paut-month').value;
    const [year, monthNumber] = month.split('-').map(Number);
    const offset = (new Date(year, monthNumber - 1, 1).getDay() + 6) % 7;
    const days = new Date(year, monthNumber, 0).getDate();
    const entries = new Map(snapshot.days.map(day => [day[0], day]));
    const cells = Array.from({ length: offset }, () => document.createElement('span'));
    const detail = byId('paut-day-detail');
    detail.textContent = 'Pilih tarikh untuk lihat aktiviti.';
    for (let day = 1; day <= days; day++) {
      const date = month + '-' + String(day).padStart(2, '0');
      const entry = entries.get(date);
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'rounded-lg py-2 ' + (entry ? 'bg-amber-300 text-slate-900' : 'bg-slate-800 text-white');
      cell.textContent = day;
      cell.setAttribute('aria-label', date + (entry ? ', ada aktiviti' : ', tiada aktiviti'));
      cell.addEventListener('click', () => {
        detail.textContent = entry
          ? date + ' · ' + Math.floor(entry[1] / 60) + ' min · ' + entry[2] + ' betul · ' +
            entry[3] + ' kuiz · Sifir ' + (entry[4] ? 'lulus' : 'belum lulus')
          : date + ' · Tiada aktiviti direkodkan.';
      });
      cells.push(cell);
    }
    byId('paut-calendar').replaceChildren(...cells);
  }

  async function publish(keepalive = false) {
    const credentials = link;
    dirty = false;
    lastAttempt = Date.now();
    let result;
    try {
      result = await api(credentials.expires ? 'publish' : 'create', credentials,
        window.getAnakBijakSharedActivity(), keepalive);
    } catch (error) {
      dirty = true;
      if ([404, 410].includes(error.status) && link === credentials) {
        setLink(null);
        status.textContent = 'Kod sudah tamat. Jana kod baharu pada telefon anak.';
        return;
      }
      throw error;
    }
    if (link !== credentials) return;
    credentials.expires = result.expires || credentials.expires;
    credentials.paired = result.paired ?? credentials.paired;
    localStorage.setItem(key, JSON.stringify(credentials));
    status.textContent = credentials.paired
      ? 'Telefon ibu bapa dipautkan. Aktiviti dikemas kini semasa AnakBijak dibuka dan dalam talian.'
      : 'Masukkan kod ini pada telefon ibu bapa dalam masa 10 minit.';
  }

  async function refresh() {
    if (link.role === 'child') return publish();
    if (link.pending) {
      await api('pair', link);
      link.pending = false;
      localStorage.setItem(key, JSON.stringify(link));
    }
    refreshAt = Date.now();
    try {
      ({ snapshot, updated } = await api('read', link));
      renderReport();
      status.textContent = 'Paparan telefon ibu bapa · Lihat sahaja';
    } catch (error) {
      if ([403, 404].includes(error.status)) {
        snapshot = null;
        report.hidden = true;
      }
      throw error;
    }
  }

  byId('paut-start').addEventListener('click', () => run(async () => {
    setLink({ role: 'child', code: randomHex(12), token: randomHex(32) });
    await publish();
  }));
  byId('paut-join').addEventListener('submit', event => {
    event.preventDefault();
    const input = byId('paut-code-input');
    const code = input.value.replace(/[\s-]/g, '').toLowerCase();
    if (!/^[a-f0-9]{24}$/.test(code)) {
      status.textContent = 'Masukkan kod yang dijana pada telefon anak.';
      return;
    }
    run(async () => {
      setLink({ role: 'parent', code, token: randomHex(32), pending: true });
      try { await refresh(); } catch (error) {
        if (link.pending && [404, 409].includes(error.status)) setLink(null);
        throw error;
      }
      input.value = '';
    });
  });
  byId('paut-refresh').addEventListener('click', () => run(refresh));
  byId('paut-stop').addEventListener('click', () => run(async () => {
    if (link.role === 'child') {
      try { await api('revoke', link); } catch (error) {
        if (error.status !== 404) throw error;
      }
    }
    setLink(null);
    status.textContent = 'Pautan dikeluarkan daripada telefon ini.';
  }));
  byId('paut-copy').addEventListener('click', () => run(async () => {
    await navigator.clipboard.writeText(byId('paut-code-value').textContent);
    status.textContent = 'Kod disalin. Kongsi dengan ibu bapa sahaja.';
  }));
  byId('paut-month').addEventListener('change', renderCalendar);

  function tick() {
    if (!link || busy || !navigator.onLine || document.hidden) return;
    const parentPanelOpen = panel.getClientRects().length > 0;
    if (link.role === 'child' && Date.now() - lastAttempt >= 15000 &&
        (dirty || (!link.paired && parentPanelOpen))) run(() => publish());
    if (link.role === 'parent' && parentPanelOpen && Date.now() - refreshAt >= 30000) run(refresh);
  }

  window.queueAnakBijakActivitySync = () => { dirty = true; };
  window.addEventListener('online', tick);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && link?.role === 'child' && link.expires && dirty && !busy) {
      run(() => publish(true));
    } else {
      tick();
    }
  });
  renderButtons();
  setInterval(tick, 4000);
  tick();
})();
