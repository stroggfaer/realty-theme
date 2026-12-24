(() => {
    'use strict';

    const config = window.RealtyPropertyLocationMap;
    const root = document.getElementById('realty-property-location-map');
    if (!config || !root) return;

    const canvas = document.getElementById('realty-property-location-canvas');
    const search = document.getElementById('realty-property-location-search');
    const find = document.getElementById('realty-property-location-find');
    const results = document.getElementById('realty-property-location-results');
    const status = document.getElementById('realty-property-location-status');
    const formats = JSON.parse(root.dataset.formats);
    const names = ['address', 'latitude', 'longitude'];
    let map;
    let revision = 0;
    let coordinateTimer;
    let writingFields = false;
    let editedField = null;

    function field(name) {
        return document.querySelector('input[name="pods_meta_' + name + '"]:not([type="hidden"])');
    }

    function readCoordinates() {
        const coordinates = names.slice(1).map(name => {
            const input = field(name);
            if (!input || input.value.trim() === '') return NaN;
            const format = formats[name];
            let value = input.value.trim();
            if (format.thousands && input.type !== 'number') {
                value = value.split(format.thousands).join('');
            }
            return Number(value.replace(',', '.'));
        });
        return validCoordinates(coordinates) ? coordinates : null;
    }

    function validCoordinates(coordinates) {
        return coordinates.every(Number.isFinite) &&
            Math.abs(coordinates[0]) <= 90 && Math.abs(coordinates[1]) <= 180;
    }

    // Обновляем и видимое поле, и внутреннее состояние формы Pods DFV.
    function writeField(name, value, storedValue = value) {
        const input = field(name);
        if (!input || input.readOnly || input.disabled) return;

        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));

        const api = window.PodsDFVAPI;
        if (api && typeof api.setFieldValue === 'function') {
            const metadata = input.closest('.pods-dfv-field')?.querySelector('.pods-dfv-field-data');
            const context = metadata?.dataset;
            api.setFieldValue(
                input.name,
                storedValue,
                context?.pod || 'property',
                context?.itemId || null,
                context?.formCounter || null
            );
        }
    }

    function writeLocation(coordinates, address) {
        writingFields = true;
        try {
            if (coordinates) {
                names.slice(1).forEach((name, index) => {
                    const input = field(name);
                    const format = formats[name];
                    const value = coordinates[index].toFixed(Math.min(8, format.decimals));
                    writeField(name, input.type === 'number' ? value : value.replace('.', format.dot), Number(value));
                });
            }
            if (address) {
                writeField('address', address);
                search.value = address;
            }
        } finally {
            writingFields = false;
        }
    }

    function clearResults() {
        results.replaceChildren();
        results.hidden = true;
    }

    function beginAction() {
        clearTimeout(coordinateTimer);
        clearResults();
        editedField = null;
        return ++revision;
    }

    function selectResult(result, message = 'Адрес и координаты заполнены.') {
        beginAction();
        map.setMarker(result.coordinates, true, result.address);
        writeLocation(result.coordinates, result.address);
        status.textContent = message;
    }

    function showResults(matches) {
        if (matches.length < 2) return;
        results.hidden = false;
        const label = document.createElement('p');
        label.textContent = 'Другие найденные адреса:';
        results.append(label);
        matches.slice(1).forEach(result => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'button button-link';
            button.style.display = 'block';
            button.style.whiteSpace = 'normal';
            button.style.textAlign = 'left';
            button.textContent = result.address;
            button.addEventListener('click', () => selectResult(result));
            results.append(button);
        });
    }

    async function findAddress(address) {
        const query = address.trim();
        if (!map || !query) return;
        const current = beginAction();
        status.textContent = 'Поиск адреса…';
        try {
            const matches = await map.geocode(query);
            if (current !== revision) return;
            if (!matches.length) {
                status.textContent = 'Адрес не найден. Уточните город, улицу и номер дома.';
                return;
            }
            selectResult(matches[0]);
            showResults(matches);
        } catch (error) {
            if (current === revision) {
                status.textContent = config.provider === 'osm'
                    ? 'Не удалось найти адрес. Проверьте доступность сервера Photon.'
                    : 'Не удалось найти адрес. Проверьте подключение геокодера и API-ключ.';
            }
        }
    }

    async function reverseLocation(coordinates, fromFields = false) {
        const current = beginAction();
        map.setMarker(coordinates, fromFields);
        if (!fromFields) writeLocation(coordinates);
        status.textContent = 'Определение адреса по координатам…';
        try {
            const matches = await map.geocode(coordinates);
            if (current !== revision) return;
            if (!matches.length) {
                status.textContent = 'Координаты установлены. Уточните адрес вручную.';
                return;
            }
            const address = matches[0].address;
            map.setMarker(coordinates, false, address);
            writeLocation(null, address);
            status.textContent = 'Адрес и координаты заполнены.';
        } catch (error) {
            if (current === revision) {
                status.textContent = 'Координаты установлены, но адрес определить не удалось.';
            }
        }
    }

    async function createYandexMap(center, zoom) {
        if (!window.ymaps) throw new Error('API unavailable');
        await new Promise((resolve, reject) => window.ymaps.ready(resolve, reject));
        const api = window.ymaps;
        const instance = new api.Map(canvas, { center, zoom, controls: ['zoomControl'] });
        let marker;
        instance.events.add('click', event => reverseLocation(event.get('coords')));
        return {
            setMarker(coordinates, recenter, address) {
                if (!marker) {
                    marker = new api.Placemark(coordinates, {}, { draggable: true });
                    marker.events.add('dragstart', beginAction);
                    marker.events.add('dragend', () => reverseLocation(marker.geometry.getCoordinates()));
                    instance.geoObjects.add(marker);
                }
                marker.geometry.setCoordinates(coordinates);
                if (address) {
                    // Текст адреса может содержать HTML-символы.
                    const text = document.createElement('span');
                    text.textContent = address;
                    marker.properties.set('balloonContent', text.innerHTML);
                } else {
                    marker.properties.unset('balloonContent');
                }
                if (recenter) instance.setCenter(coordinates, 16);
            },
            async geocode(query) {
                const response = await api.geocode(query, { results: typeof query === 'string' ? 5 : 1 });
                const matches = [];
                for (let index = 0; index < response.geoObjects.getLength(); index++) {
                    const item = response.geoObjects.get(index);
                    matches.push({
                        coordinates: item.geometry.getCoordinates(),
                        address: item.getAddressLine()
                    });
                }
                return matches.filter(item => item.address && validCoordinates(item.coordinates));
            },
            resize() {
                instance.container.fitToViewport();
            }
        };
    }

    function createOsmMap(center, zoom) {
        if (!window.L) throw new Error('Leaflet unavailable');
        const api = window.L;
        const instance = api.map(canvas).setView(center, zoom);
        api.tileLayer(window.RealtyOsmSettings.tileUrl, {
            maxNativeZoom: 19,
            maxZoom: 20,
            referrerPolicy: 'strict-origin-when-cross-origin',
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        }).addTo(instance);
        let marker;
        const geocodeCache = new Map();
        const fromPosition = position => [position.lat, position.lng];
        instance.on('click', event => reverseLocation(fromPosition(event.latlng)));

        function formatAddress(properties) {
            const street = [properties.street, properties.housenumber].filter(Boolean).join(', ');
            const parts = [properties.country, properties.state, properties.city || properties.town || properties.village || properties.locality,
                street || properties.name, properties.postcode];
            return [...new Set(parts.filter(Boolean))].join(', ');
        }

        return {
            setMarker(coordinates, recenter, address) {
                if (!marker) {
                    marker = api.marker(coordinates, { draggable: true }).addTo(instance);
                    marker.on('dragstart', beginAction);
                    marker.on('dragend', () => reverseLocation(fromPosition(marker.getLatLng())));
                }
                marker.setLatLng(coordinates);
                if (address) {
                    const content = document.createElement('span');
                    content.textContent = address;
                    marker.bindPopup(content);
                } else {
                    marker.unbindPopup();
                }
                if (recenter) instance.setView(coordinates, 16);
            },
            async geocode(query) {
                const forward = typeof query === 'string';
                const base = config.photonUrl.replace(/\/+$/, '');
                const url = new URL(base + (forward ? '/api' : '/reverse'));
                url.searchParams.set('lang', 'ru');
                url.searchParams.set('limit', forward ? '5' : '1');
                if (forward) {
                    url.searchParams.set('q', query);
                } else {
                    url.searchParams.set('lat', query[0]);
                    url.searchParams.set('lon', query[1]);
                }
                const requestUrl = url.toString();
                if (geocodeCache.has(requestUrl)) return geocodeCache.get(requestUrl);
                const request = fetch(requestUrl, { referrerPolicy: 'strict-origin-when-cross-origin' })
                    .then(response => {
                        if (!response.ok) throw new Error('Photon: ' + response.status);
                        return response.json();
                    })
                    .then(data => (data.features || []).map(item => ({
                        coordinates: [item.geometry.coordinates[1], item.geometry.coordinates[0]],
                        address: formatAddress(item.properties || {})
                    })).filter(item => item.address && validCoordinates(item.coordinates)));
                geocodeCache.set(requestUrl, request);
                try {
                    return await request;
                } catch (error) {
                    geocodeCache.delete(requestUrl);
                    throw error;
                }
            },
            resize() {
                instance.invalidateSize();
            }
        };
    }

    function createGoogleMap(center, zoom) {
        if (!window.google?.maps) throw new Error('API unavailable');
        const api = window.google.maps;
        const toPosition = coordinates => ({ lat: coordinates[0], lng: coordinates[1] });
        const fromPosition = position => [position.lat(), position.lng()];
        const instance = new api.Map(canvas, {
            center: toPosition(center),
            zoom,
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: false
        });
        const geocoder = new api.Geocoder();
        const balloon = new api.InfoWindow();
        let marker;
        instance.addListener('click', event => reverseLocation(fromPosition(event.latLng)));
        return {
            setMarker(coordinates, recenter, address) {
                if (!marker) {
                    marker = new api.Marker({ map: instance, draggable: true });
                    marker.addListener('dragstart', beginAction);
                    marker.addListener('dragend', event => reverseLocation(fromPosition(event.latLng)));
                    marker.addListener('click', () => {
                        if (marker.getTitle()) balloon.open(instance, marker);
                    });
                }
                balloon.close();
                marker.setPosition(toPosition(coordinates));
                marker.setTitle(address || '');
                if (address) {
                    const content = document.createElement('span');
                    content.textContent = address;
                    balloon.setContent(content);
                }
                if (recenter) {
                    instance.setCenter(toPosition(coordinates));
                    instance.setZoom(16);
                }
            },
            async geocode(query) {
                const request = typeof query === 'string' ? { address: query } : { location: toPosition(query) };
                return new Promise((resolve, reject) => {
                    geocoder.geocode(request, (matches, code) => {
                        if (code === 'ZERO_RESULTS') return resolve([]);
                        if (code !== 'OK') return reject(new Error(code));
                        resolve(matches.slice(0, 5).map(item => ({
                            coordinates: fromPosition(item.geometry.location),
                            address: item.formatted_address
                        })).filter(item => item.address && validCoordinates(item.coordinates)));
                    });
                });
            },
            resize() {
                api.event.trigger(instance, 'resize');
            }
        };
    }

    function onFieldInput(event) {
        if (writingFields || !map) return;
        if (event.target === field('address')) {
            beginAction();
            editedField = 'address';
            search.value = event.target.value;
            return;
        }
        if (event.target === field('latitude') || event.target === field('longitude')) {
            beginAction();
            editedField = 'coordinates';
            coordinateTimer = setTimeout(() => {
                const coordinates = readCoordinates();
                if (coordinates) {
                    map.setMarker(coordinates, true);
                    status.textContent = 'Координаты изменены. Завершите редактирование для поиска адреса.';
                } else {
                    status.textContent = 'Укажите корректные широту и долготу или выберите точку на карте.';
                }
            }, 700);
        }
    }

    function onFieldChange(event) {
        if (writingFields || !map) return;
        if (event.target === field('address') && editedField === 'address') {
            editedField = null;
            if (event.target.value.trim()) findAddress(event.target.value);
        } else if ((event.target === field('latitude') || event.target === field('longitude')) && editedField === 'coordinates') {
            editedField = null;
            const coordinates = readCoordinates();
            if (coordinates) reverseLocation(coordinates, true);
        }
    }

    async function initialize() {
        if (!config.configured) {
            status.textContent = 'Укажите API-ключ выбранного сервиса в настройках темы → API Карта.';
            canvas.hidden = true;
            return;
        }
        const inputs = names.map(field);
        if (inputs.some(input => !input || input.readOnly || input.disabled)) {
            status.textContent = 'Поля адреса и координат недоступны для редактирования.';
            canvas.hidden = true;
            return;
        }

        const coordinates = readCoordinates();
        search.value = field('address').value;
        const center = coordinates || (validCoordinates(config.center) ? config.center : [55.7558, 37.6173]);
        const zoom = coordinates ? 16 : Math.max(1, Math.min(20, config.zoom || 12));
        try {
            if (config.provider === 'osm') {
                map = createOsmMap(center, zoom);
            } else if (config.provider === 'yandex') {
                map = await createYandexMap(center, zoom);
            } else {
                map = createGoogleMap(center, zoom);
            }
            if (coordinates) map.setMarker(coordinates, false, field('address').value);
            find.disabled = false;
            status.textContent = 'Выберите адрес или точку на карте.';
            if (typeof ResizeObserver !== 'undefined') {
                new ResizeObserver(() => map.resize()).observe(canvas);
            }
            document.addEventListener('input', onFieldInput);
            document.addEventListener('change', onFieldChange);
            document.addEventListener('focusout', onFieldChange);
            document.addEventListener('keydown', event => {
                if (event.key === 'Enter' && event.target === field('address')) {
                    event.preventDefault();
                    findAddress(event.target.value);
                }
            });
        } catch (error) {
            status.textContent = config.provider === 'osm'
                ? 'Не удалось загрузить OpenStreetMap. Проверьте подключение к сервису.'
                : 'Не удалось загрузить карту. Проверьте API-ключ и подключение к сервису.';
        }
    }

    find.addEventListener('click', () => findAddress(search.value));
    search.addEventListener('input', beginAction);
    search.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
            event.preventDefault();
            findAddress(search.value);
        }
    });

    // Pods отображает свои поля асинхронно после загрузки страницы.
    function waitForFields() {
        if (names.every(name => field(name))) {
            initialize();
            return;
        }
        const observer = new MutationObserver(() => {
            if (names.every(name => field(name))) {
                observer.disconnect();
                clearTimeout(timeout);
                initialize();
            }
        });
        observer.observe(document.body, { childList: true, subtree: true });
        const timeout = setTimeout(() => {
            observer.disconnect();
            status.textContent = 'Поля адреса и координат не найдены.';
        }, 10000);
    }

    waitForFields();
})();
