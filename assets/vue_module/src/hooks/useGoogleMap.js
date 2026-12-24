import { ref, shallowRef, watch } from 'vue';
import { createApp } from 'vue';
import PropertyPopover from '../components/PropertyPopover.js';

/**
 * Создает класс CustomPriceMarker только когда Google Maps загружен
 * Lazy initialization чтобы избежать ошибки "google is not defined"
 */
function createCustomPriceMarkerClass() {
  if (typeof google === 'undefined' || !google.maps) {
    console.warn('[CustomPriceMarker] Google Maps API not loaded yet');
    return null;
  }
  
  return class CustomPriceMarker extends google.maps.OverlayView {
  constructor(position, propertyData, onClick) {
    super();
    this.position = position;
    this.propertyData = propertyData;
    this.onClick = onClick;
    this.div = null;
    this.lastLeft = null;
    this.lastTop = null;
  }

  onAdd() {
    this.div = document.createElement('div');
    this.div.className = 'map-marker-price';
    this.div.setAttribute('role', 'button');
    this.div.setAttribute('aria-label', `Объект: ${this.propertyData.title}, цена: ${this.propertyData.price}`);
    this.div.innerHTML = `<span class="price-text">${this.propertyData.price} ₽</span>`;
    
    // Hover эффекты - поднимаем z-index и выделяем
    this.div.addEventListener('mouseenter', () => {
      this.div.classList.add('hover');
      // Поднимаем z-index при наведении
      this.div.style.zIndex = '100';
    });
    this.div.addEventListener('mouseleave', () => {
      this.div.classList.remove('hover');
      // Возвращаем обычный z-index
      this.div.style.zIndex = '10';
    });
    
    // Click handler
    this.div.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onClick(this.propertyData, this.div);
    });
    
    const panes = this.getPanes();
    panes.overlayMouseTarget.appendChild(this.div);
  }

  draw() {
    const projection = this.getProjection();
    if (!projection || !this.div) return;
    
    const pos = projection.fromLatLngToDivPixel(this.position);
    
    // Округляем значения для избежания sub-pixel дрожания
    const left = Math.round(pos.x);
    const top = Math.round(pos.y);
    
    // Обновляем только если позиция изменилась (избегаем лишних reflow)
    if (this.lastLeft !== left || this.lastTop !== top) {
      this.div.style.left = left + 'px';
      this.div.style.top = top + 'px';
      this.div.style.transform = 'translate(-50%, -100%)';
      
      this.lastLeft = left;
      this.lastTop = top;
    }
  }

  onRemove() {
    if (this.div && this.div.parentNode) {
      this.div.parentNode.removeChild(this.div);
      this.div = null;
    }
  }
  
  // Метод для совместимости с google.maps.Marker API
  getPosition() {
    return this.position;
  }
  
  setMap(map) {
    if (map) {
      super.setMap(map);
    } else {
      this.onRemove();
      super.setMap(null);
    }
  }
};
}

/**
 * Общий хук для Google Maps, Яндекс Карт и OpenStreetMap
 * Содержит бизнес-логику: инициализация, маркеры, события
 */
export function useGoogleMap(options = {}) {
    const isYandex = window.realtyMapProvider === 'yandex';
    const isOsm = window.realtyMapProvider === 'osm';
    let sizeObserver;
    let disposed = false;
    let pendingCoordinates = null;
    let initializing = false;
    let CustomPriceMarker;

    const {
        mapId = 'property-map',
        container = null,
        singleZoom = 15,
        defaultZoom = 6,
        defaultCenter = { lat: 55.7558, lng: 37.6173 },
        onMarkerClick = null,
        onMapReady = null
    } = options;

    // Состояние
    const map = shallowRef(null);
    const markers = shallowRef([]);
    const infoWindows = ref([]);
    const markerMap = shallowRef({});
    const isLoading = ref(true);
    const isMapReady = ref(false);
    const coordinates = ref([]);
    
    // Управление popover
    let activePopovers = [];
    let activeMarkerElement = null; // Ссылка на текущий активный маркер (для toggle)

    // Инициализация карты после готовности выбранного API
    async function initMap(mapCoordinates = [], singleProperty = false, lat = null, lng = null) {
        if (initializing || map.value || disposed) return;
        initializing = true;
        pendingCoordinates = mapCoordinates;
        try {
            if (isYandex) {
                if (!window.ymaps) throw new Error('Яндекс Карты API не загружен');
                await new Promise((resolve, reject) => ymaps.ready(resolve, reject));
            } else if (isOsm) {
                if (!window.L) throw new Error('Leaflet API не загружен');
            } else if (!window.google?.maps) {
                throw new Error('Google Maps API не загружен');
            }
            if (disposed) return;
            if (!isYandex && !isOsm) CustomPriceMarker = createCustomPriceMarkerClass();
            mapCoordinates = pendingCoordinates;
            const mapContainer = container || document.getElementById(mapId);
            if (!mapContainer) {
                console.error('Контейнер для карты не найден:', mapId);
                isLoading.value = false;
                return;
            }

            let mapCenter = { ...defaultCenter };
            let mapZoom = defaultZoom;

            // Если это одиночный объект
            if (singleProperty && lat !== null && lng !== null) {
                mapCenter = {
                    lat: parseFloat(lat),
                    lng: parseFloat(lng)
                };
                mapZoom = singleZoom;
            } else if (mapCoordinates && mapCoordinates.length > 0) {
                mapCenter = {
                    lat: parseFloat(mapCoordinates[0].lat),
                    lng: parseFloat(mapCoordinates[0].lng)
                };
            }

            const mapOptions = {
                zoom: mapZoom,
                center: mapCenter,
                mapTypeId: 'roadmap'
            };

            if (isOsm) {
                map.value = L.map(mapContainer).setView([mapCenter.lat, mapCenter.lng], mapZoom);
                L.tileLayer(window.RealtyOsmSettings.tileUrl, {
                    maxNativeZoom: 19,
                    maxZoom: 20,
                    referrerPolicy: 'strict-origin-when-cross-origin',
                    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                }).addTo(map.value);
                if (typeof ResizeObserver !== 'undefined') {
                    sizeObserver = new ResizeObserver(() => map.value?.invalidateSize());
                    sizeObserver.observe(mapContainer);
                }
            } else if (isYandex) {
                map.value = new ymaps.Map(mapContainer, {
                    center: [mapCenter.lat, mapCenter.lng],
                    zoom: mapZoom,
                    controls: ['zoomControl']
                });
            } else {
                map.value = new google.maps.Map(mapContainer, mapOptions);
            }

            // Убрали слушатели center_changed, zoom_changed, drag
            // Теперь popover использует requestAnimationFrame для постоянного трекинга позиции
            // Это решает проблему инерции карты и работает намного плавнее

            // Добавляем маркеры
            if (singleProperty && lat !== null && lng !== null) {
                addSingleMarker(lat, lng);
            } else if (mapCoordinates && mapCoordinates.length > 0) {
                addMarkers(mapCoordinates);
            }

            isMapReady.value = true;
            isLoading.value = false;

            if (onMapReady) {
                onMapReady(map.value);
            }
        } catch (error) {
            console.error('Ошибка инициализации карты:', error);
            isLoading.value = false;
        } finally {
            initializing = false;
        }
    }

    // Добавить маркер для одиночного объекта
    function addSingleMarker(lat, lng) {
        if (isOsm) {
            const marker = L.marker([Number(lat), Number(lng)], { title: 'Объект недвижимости' }).addTo(map.value);
            markers.value = [...markers.value, marker];
            return;
        }
        if (isYandex) {
            const marker = new ymaps.Placemark([Number(lat), Number(lng)], {
                hintContent: 'Объект недвижимости'
            });
            map.value.geoObjects.add(marker);
            markers.value = [...markers.value, marker];
            return;
        }
        const marker = new google.maps.Marker({
            position: {
                lat: parseFloat(lat),
                lng: parseFloat(lng)
            },
            map: map.value,
            title: 'Объект недвижимости'
        });
        markers.value = [...markers.value, marker];
    }

    // Добавить маркеры для списка объектов
    function addMarkers(newCoordinates) {
        clearMarkers();

        const nextMarkers = [];
        newCoordinates.forEach(coord => {
            const position = {
                lat: parseFloat(coord.lat),
                lng: parseFloat(coord.lng)
            };

            // Используем кастомный маркер с ценой
            let marker;
            if (isOsm) {
                marker = addOsmPriceMarker(position, coord);
            } else if (isYandex) {
                marker = addYandexPriceMarker(position, coord);
            } else {
                marker = new CustomPriceMarker(position, coord, handleMarkerClick);
                marker.setMap(map.value);
            }
            nextMarkers.push(marker);
            markerMap.value[coord.id] = {
                marker: marker
            };
        });

        markers.value = nextMarkers;

        // Автоматическое масштабирование
        if (isOsm) {
            if (markers.value.length > 1) {
                map.value.fitBounds(L.latLngBounds(markers.value.map(marker => marker.getLatLng())), { padding: [40, 40], maxZoom: 16 });
            } else if (markers.value.length === 1) {
                map.value.panTo(markers.value[0].getLatLng());
            }
        } else if (isYandex) {
            if (markers.value.length > 1) {
                map.value.setBounds(map.value.geoObjects.getBounds(), { checkZoomRange: true, zoomMargin: 40 });
            } else if (markers.value.length === 1) {
                map.value.setCenter(markers.value[0].geometry.getCoordinates());
            }
        } else if (markers.value.length > 1) {
            const bounds = new google.maps.LatLngBounds();
            markers.value.forEach(marker => bounds.extend(marker.getPosition()));
            map.value.fitBounds(bounds);
        } else if (markers.value.length === 1) {
            map.value.setCenter(markers.value[0].getPosition());
        }
    }
    
    function addOsmPriceMarker(position, coord) {
        const element = document.createElement('div');
        element.className = 'map-marker-price';
        element.style.left = '0';
        element.style.top = '0';
        element.style.transform = 'translate(-50%, -100%)';
        element.setAttribute('role', 'button');
        element.setAttribute('aria-label', 'Объект: ' + coord.title + ', цена: ' + coord.price);
        const price = document.createElement('span');
        price.className = 'price-text';
        price.textContent = coord.price + ' ₽';
        element.appendChild(price);

        const marker = L.marker([position.lat, position.lng], {
            icon: L.divIcon({ html: element, className: 'realty-osm-price-icon', iconSize: [0, 0], iconAnchor: [0, 0] }),
            riseOnHover: true,
            title: coord.title
        }).addTo(map.value);
        marker.on('click', () => handleMarkerClick(coord, element));
        marker.on('mouseover', () => element.classList.add('hover'));
        marker.on('mouseout', () => element.classList.remove('hover'));
        return marker;
    }

    function addYandexPriceMarker(position, coord) {
        let markerElement = null;
        const Layout = ymaps.templateLayoutFactory.createClass(
            '<div class="map-marker-price" style="transform:translate(-50%, -100%)"><span class="price-text"></span></div>',
            {
                build() {
                    Layout.superclass.build.call(this);
                    markerElement = this.getParentElement().querySelector('.map-marker-price');
                    markerElement.querySelector('.price-text').textContent = coord.price + ' ₽';
                    markerElement.setAttribute('role', 'button');
                    markerElement.setAttribute('aria-label', 'Объект: ' + coord.title + ', цена: ' + coord.price);
                },
                clear() {
                    markerElement = null;
                    Layout.superclass.clear.call(this);
                }
            }
        );
        const marker = new ymaps.Placemark([position.lat, position.lng], {}, {
            iconLayout: Layout,
            iconShape: { type: 'Rectangle', coordinates: [[-60, -34], [60, 0]] },
            openBalloonOnClick: false,
            openHintOnHover: false
        });
        marker.events.add('click', () => {
            if (markerElement) handleMarkerClick(coord, markerElement);
        });
        marker.events.add('mouseenter', () => {
            if (markerElement) markerElement.classList.add('hover');
        });
        marker.events.add('mouseleave', () => {
            if (markerElement) markerElement.classList.remove('hover');
        });
        map.value.geoObjects.add(marker);
        return marker;
    }

    // Обработчик клика на маркер (работает как toggle)
    function handleMarkerClick(propertyData, markerElement) {
        // Проверяем, это тот же самый маркер? (toggle)
        if (activeMarkerElement === markerElement && activePopovers.length > 0) {
            // Повторный клик на тот же маркер - закрываем
            closeAllPopovers();
            activeMarkerElement = null;
            return;
        }
        
        // Клик на другой маркер или первый клик - открываем
        // Закрыть все открытые popover
        closeAllPopovers();
        
        // Убираем active класс у всех маркеров
        document.querySelectorAll('.map-marker-price').forEach(marker => {
            marker.classList.remove('active');
            marker.style.zIndex = '10';
        });
        
        // Добавляем active класс к текущему маркеру
        if (markerElement) {
            markerElement.classList.add('active');
            markerElement.style.zIndex = '100';
            activeMarkerElement = markerElement; // Запоминаем активный маркер
        }
        
        // Создать и показать новый popover
        showPropertyPopover(propertyData, markerElement);
        
        // Убрали подсветку карточки и скролл - только открываем popover
        // highlightPropertyCard(propertyData.id); // отключено
    }
    
    // Показать popover с информацией об объекте
    function showPropertyPopover(propertyData, anchorElement) {
        const container = document.createElement('div');
        container.className = 'map-marker-popover-container';
        document.body.appendChild(container);
        const app = createApp(PropertyPopover, {
            propertyData,
            anchorElement,
            onClose: () => {
                app.unmount();
                container.remove();
                activePopovers = activePopovers.filter(p => p !== app);
                activeMarkerElement = null; // Сбрасываем активный маркер
            }
        });
        
        app.mount(container);
        activePopovers.push(app);
    }
    
    // Закрыть все popover
    function closeAllPopovers() {
        activePopovers.forEach(app => {
            try {
                app.unmount();
            } catch (e) {
                console.warn('Ошибка при закрытии popover:', e);
            }
        });
        activePopovers = [];
        activeMarkerElement = null; // Сбрасываем активный маркер
        document.querySelectorAll('.map-marker-popover-container').forEach(el => el.remove());
        
        // Убираем active класс у всех маркеров
        document.querySelectorAll('.map-marker-price.active').forEach(marker => {
            marker.classList.remove('active');
            marker.style.zIndex = '10';
        });
    }
    
    // Обновить позиции всех активных popover
    // Очистка маркеров
    function clearMarkers() {
        markers.value.forEach(marker => {
            if (isOsm && map.value) {
                marker.remove();
            } else if (isYandex && map.value) {
                map.value.geoObjects.remove(marker);
            } else if (marker && typeof marker.setMap === 'function') {
                marker.setMap(null);
            } else if (marker && typeof marker.onRemove === 'function') {
                marker.onRemove();
            }
        });
        markers.value = [];
        
        // Закрываем InfoWindow с проверкой
        infoWindows.value.forEach(iw => {
            if (iw && typeof iw.close === 'function') {
                iw.close();
            }
        });
        infoWindows.value = [];
        markerMap.value = {};
        
        // Закрыть все popover
        closeAllPopovers();
    }

    // Выделение карточки в списке
    function highlightPropertyCard(propertyId) {
        document.querySelectorAll('.property-card').forEach(card => {
            card.classList.remove('highlighted');
        });

        const card = document.querySelector(`.property-card[data-id="${propertyId}"]`);
        if (card) {
            card.classList.add('highlighted');
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }

    // Центрирование карты на объекте
    function panToProperty(propertyId, lat, lng) {
        if (!map.value) return;

        if (isOsm) {
            map.value.setView([Number(lat), Number(lng)], 14);
            return;
        }
        if (isYandex) {
            map.value.setCenter([Number(lat), Number(lng)], 14);
            return;
        }
        const position = new google.maps.LatLng(parseFloat(lat), parseFloat(lng));
        map.value.panTo(position);
        map.value.setZoom(14);

        if (markerMap.value[propertyId]) {
            // Закрываем все InfoWindow (если они есть)
            infoWindows.value.forEach(iw => {
                if (iw && typeof iw.close === 'function') {
                    iw.close();
                }
            });
            
            // Открываем InfoWindow только если он существует
            // (для кастомных маркеров используем popover, а не InfoWindow)
            const markerData = markerMap.value[propertyId];
            if (markerData.infoWindow && typeof markerData.infoWindow.open === 'function') {
                markerData.infoWindow.open(
                    map.value,
                    markerData.marker
                );
            }
        }
    }

    // Обновление координат
    function updateCoordinates(newCoordinates) {
        if (!map.value) {
            pendingCoordinates = newCoordinates;
            if (!initializing) initMap(newCoordinates);
            return;
        }

        // addMarkers() сам вызывает clearMarkers()
        // coordinates.value уже содержит все координаты (включая пагинацию)
        addMarkers(newCoordinates);
    }

    // Обработчик клика по кнопке карты
    function handleCardClick(event) {
        const mapButton = event.target.closest('.js-map-location');
        if (!mapButton || !map.value) return;

        event.preventDefault();
        event.stopPropagation();

        const id = mapButton.dataset.id;
        const lat = mapButton.dataset.lat;
        const lng = mapButton.dataset.lng;

        if (lat && lng) {
            // Убираем активный класс у всех кнопок карты
            document.querySelectorAll('.js-map-location').forEach(btn => {
                btn.classList.remove('active');
            });
            // Добавляем активный класс текущей кнопке
            mapButton.classList.add('active');

            panToProperty(id, lat, lng);
        }
    }

    // Обработчик AJAX завершения фильтрации
    function handleAjaxComplete(event, xhr, settings) {
        if (!settings.data || settings.data.indexOf('action=filter_properties_custom') === -1) {
            return;
        }

        try {
            const response = JSON.parse(xhr.responseText);
            if (response.success && response.data && response.data.coordinates) {
                updateCoordinates(response.data.coordinates);
            }
        } catch (e) {
            console.error('Ошибка при обработке ответа AJAX:', e);
        }
    }

    // Инициализация обработчиков событий (для вызова в onMounted компонента)
    function initEventListeners() {
        document.addEventListener('click', handleCardClick);
        if (typeof jQuery !== 'undefined') {
            jQuery(document).ajaxComplete(handleAjaxComplete);
        }
    }

    // Очистка обработчиков событий (для вызова в onUnmounted компонента)
    function cleanupEventListeners() {
        disposed = true;
        isMapReady.value = false;
        clearMarkers();
        if (sizeObserver) sizeObserver.disconnect();
        if (isOsm && map.value) map.value.remove();
        if (isYandex && map.value) map.value.destroy();
        map.value = null;
        if (typeof jQuery !== 'undefined') jQuery(document).off('ajaxComplete', handleAjaxComplete);
        document.removeEventListener('click', handleCardClick);
    }

    // Watch за координатами
    watch(coordinates, (newCoords) => {
        if (Array.isArray(newCoords) && (initializing || isMapReady.value)) {
            updateCoordinates(newCoords);
        }
    }, { deep: true });

    return {
        // State
        map,
        markers,
        infoWindows,
        isLoading,
        isMapReady,
        coordinates,
        
        // Methods
        initMap,
        addMarkers,
        clearMarkers,
        updateCoordinates,
        panToProperty,
        highlightPropertyCard,
        initEventListeners,
        cleanupEventListeners
    };
}
