import { ref, onMounted, onUnmounted, shallowRef } from 'vue';
import { useGoogleMap } from '../hooks/useGoogleMap.js';

/**
 * AppContentMap - Переиспользуемый компонент для отображения карты одного объекта недвижимости
 * Используется на:
 * - Single property page
 * - Dashboard modal (Показать маршрут)
 * - Любых других местах где нужна карта с одной точкой
 * 
 * @param {Number} latitude - Широта объекта (required)
 * @param {Number} longitude - Долгота объекта (required)
 * @param {String} mapId - ID контейнера карты (default: 'property-map')
 * @param {Number} zoom - Zoom уровень (default: 15)
 * @param {String} height - Высота карты (default: '400px')
 */
export default {
  name: 'AppContentMap',

  template: `
    <div :id="containerId" ref="mapContainer" :style="{ width: '100%', height: height }"></div>
  `,

  props: {
    latitude: {
      type: Number,
      required: true
    },
    longitude: {
      type: Number,
      required: true
    },
    mapId: {
      type: String,
      default: 'property-map'
    },
    zoom: {
      type: Number,
      default: 15
    },
    height: {
      type: String,
      default: '400px'
    }
  },

  setup(props) {
    const containerId = ref(props.mapId);
    const mapContainer = ref(null);
    
    let mapHook;
    const map = shallowRef(null);
    const isLoading = ref(true);
    const isMapReady = ref(false);

    onMounted(async () => {
      mapHook = useGoogleMap({
        mapId: props.mapId,
        container: mapContainer.value,
        singleZoom: props.zoom
      });
      await mapHook.initMap([], true, props.latitude, props.longitude);
      map.value = mapHook.map.value;
      isLoading.value = mapHook.isLoading.value;
      isMapReady.value = mapHook.isMapReady.value;
    });

    onUnmounted(() => {
      if (mapHook) mapHook.cleanupEventListeners();
      map.value = null;
    });

    return { containerId, mapContainer, map, isLoading, isMapReady };
  }
};
