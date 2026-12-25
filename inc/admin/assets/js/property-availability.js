(() => {
    const root = document.getElementById('realty-availability-calendar');
    if (!root) return;
    const find = name => root.querySelector(`[data-${name}]`);
    const today = root.dataset.today;
    const start = find('start');
    const end = find('end');
    const labels = { booked: 'Забронировано', manual: 'Закрыто вручную', pending: 'Ожидает подтверждения', free: 'Свободно' };
    const parseDate = value => new Date(`${value}T12:00:00`);
    const dateString = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const nextDay = date => { const next = new Date(date); next.setDate(next.getDate() + 1); return dateString(next); };
    const prettyDate = value => parseDate(value).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
    const nights = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
    const nightLabel = count => `${count} ${count % 100 >= 11 && count % 100 <= 14 ? 'ночей' : count % 10 === 1 ? 'ночь' : count % 10 >= 2 && count % 10 <= 4 ? 'ночи' : 'ночей'}`;
    start.min = today;
    let month = parseDate(`${today.slice(0, 7)}-01`);
    let intervals = [];
    let selecting = false;
    let busy = false;
    let loaded = false;

    function selectionConflict(from, to) {
        return intervals.some(item => item.type !== 'pending' && from < item.end && to > item.start);
    }

    function updateSelection() {
        end.min = start.value ? nextDay(parseDate(start.value)) : nextDay(parseDate(today));
        const valid = start.value && end.value && start.value >= today && start.value < end.value;
        const conflict = valid && selectionConflict(start.value, end.value);
        find('add').disabled = busy || !loaded || !valid || conflict;
        find('clear').hidden = !start.value && !end.value;
        find('duration').textContent = conflict ? 'Период пересекается с занятыми датами' : valid ? `${nightLabel(nights(start.value, end.value))} · освобождение ${prettyDate(end.value)}` : 'Период не выбран';
        find('instruction').textContent = selecting ? 'Выберите последнюю ночь. Можно перейти к другому месяцу.' : 'Нажмите на первую и последнюю ночь в календаре или укажите даты ниже.';
    }

    function drawCalendar() {
        find('month').textContent = month.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' });
        const grid = find('grid');
        grid.replaceChildren();
        for (const day of ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']) {
            const heading = document.createElement('span'); heading.className = 'ra-weekday'; heading.textContent = day; grid.append(heading);
        }
        const offset = (month.getDay() + 6) % 7;
        for (let i = 0; i < offset; i++) grid.append(document.createElement('span'));
        const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
        const counts = { free: 0, booked: 0, manual: 0, pending: 0 };
        for (let day = 1; day <= days; day++) {
            const date = new Date(month.getFullYear(), month.getMonth(), day, 12);
            const value = dateString(date);
            const matches = intervals.filter(item => item.start <= value && value < item.end);
            const type = ['booked', 'manual', 'pending'].find(kind => matches.some(item => item.type === kind)) || 'free';
            if (value >= today) counts[type]++;
            const button = document.createElement('button');
            button.type = 'button'; button.textContent = day; button.className = `ra-day ra-${type}`;
            button.dataset.date = value;
            button.title = `${prettyDate(value)} · ${labels[type]}`;
            button.setAttribute('aria-label', button.title);
            if (value === today) { button.classList.add('ra-today'); button.setAttribute('aria-current', 'date'); }
            if (value < today) button.classList.add('ra-past');
            button.disabled = !loaded || busy || value < today || ['booked', 'manual'].includes(type);
            if (selecting && start.value) {
                const from = value < start.value ? value : start.value;
                const last = value < start.value ? start.value : value;
                button.disabled ||= selectionConflict(from, nextDay(parseDate(last)));
            }
            const selected = start.value && start.value <= value && value < end.value;
            button.setAttribute('aria-pressed', String(Boolean(selected)));
            if (selected) {
                button.classList.add('ra-selected');
                if (value === start.value) button.classList.add('ra-first');
                if (nextDay(date) === end.value) button.classList.add('ra-last');
            }
            button.onclick = () => {
                if (!selecting) { start.value = value; end.value = nextDay(date); selecting = true; }
                else {
                    const first = start.value;
                    start.value = value < first ? value : first;
                    end.value = nextDay(parseDate(value < first ? first : value));
                    selecting = false;
                }
                drawCalendar(); updateSelection();
                grid.querySelector(`[data-date="${value}"]`)?.focus();
            };
            grid.append(button);
        }
        find('summary').textContent = loaded ? `${counts.free + counts.pending} доступно · ${counts.booked} забронировано · ${counts.manual} закрыто вручную` : 'Проверяем доступность…';
    }

    function drawBlocks() {
        const list = find('blocks'); list.replaceChildren();
        const manual = intervals.filter(item => item.type === 'manual' && item.end > today).sort((a, b) => a.start.localeCompare(b.start));
        find('block-count').textContent = String(manual.length);
        if (!manual.length) {
            const empty = document.createElement('div'); empty.className = 'ra-empty';
            const icon = document.createElement('span'); icon.className = 'dashicons dashicons-yes-alt'; icon.setAttribute('aria-hidden', 'true');
            empty.append(icon, document.createTextNode(loaded ? 'Нет активных блокировок' : 'Загрузка…')); list.append(empty);
        }
        for (const item of manual) {
            const row = document.createElement('div'); row.className = 'ra-block';
            const label = document.createElement('span'); label.className = 'ra-block-date'; label.textContent = `${prettyDate(item.start)} — ${prettyDate(item.end)}`;
            const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'ra-button'; remove.textContent = 'Освободить'; remove.disabled = busy;
            remove.setAttribute('aria-label', `Освободить период ${label.textContent}`);
            remove.onclick = () => request('remove', { block_id: item.id }); row.append(label, remove); list.append(row);
        }
    }

    function render() { drawCalendar(); updateSelection(); drawBlocks(); }
    function clearSelection() { start.value = ''; end.value = ''; selecting = false; }

    async function request(operation, fields = {}) {
        if (busy) return;
        busy = true;
        const status = find('status'); status.removeAttribute('data-error'); status.textContent = 'Обновление календаря…';
        updateSelection(); drawBlocks();
        try {
            const body = new URLSearchParams({ action: 'realty_admin_availability', property_id: root.dataset.id, nonce: root.dataset.nonce, operation, ...fields });
            const response = await fetch(window.ajaxurl, { method: 'POST', body, credentials: 'same-origin' });
            const result = await response.json();
            if (!result.success || !Array.isArray(result.data)) throw new Error(result.data?.message || 'Не удалось загрузить календарь.');
            intervals = result.data;
            loaded = true;
            if (operation === 'add') clearSelection();
            status.textContent = operation === 'read' ? '' : operation === 'add' ? 'Период заблокирован.' : 'Период освобождён.';
        } catch (error) {
            status.setAttribute('data-error', ''); status.textContent = error.message;
        } finally { busy = false; render(); }
    }

    for (const [name, delta] of [['prev', -1], ['next', 1]]) find(name).onclick = () => { month.setMonth(month.getMonth() + delta); drawCalendar(); request('read'); };
    find('today-button').onclick = () => { month = parseDate(`${today.slice(0, 7)}-01`); drawCalendar(); request('read'); };
    start.onchange = () => { selecting = false; if (start.value && (!end.value || end.value <= start.value)) end.value = nextDay(parseDate(start.value)); drawCalendar(); updateSelection(); };
    end.onchange = () => { selecting = false; drawCalendar(); updateSelection(); };
    find('clear').onclick = () => { clearSelection(); drawCalendar(); updateSelection(); };
    find('add').onclick = () => request('add', { start: start.value, end: end.value });
    window.addEventListener('focus', () => request('read'));
    render();
    request('read');
})();
