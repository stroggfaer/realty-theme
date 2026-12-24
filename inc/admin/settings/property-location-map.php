<?php
/**
 * Карта выбора адреса в существующей форме Pods недвижимости.
 */

if ( ! defined( 'ABSPATH' ) ) {
    exit;
}

/**
 * Подключает выбранный картографический сервис только в редакторе недвижимости.
 */
function realty_enqueue_property_location_map( $hook ) {
    $screen = get_current_screen();
    if ( ! in_array( $hook, array( 'post.php', 'post-new.php' ), true ) || ! $screen || $screen->post_type !== 'property' ) {
        return;
    }

    $provider = realty_get_map_provider();
    $api_key = get_option( $provider === 'yandex' ? 'yandex_maps_api_key' : 'google_maps_api_key', '' );
    $dependencies = array();

    if ( $provider === 'osm' ) {
        $dependencies[] = realty_enqueue_osm_assets( true );
    } elseif ( $api_key !== '' ) {
        $url = $provider === 'yandex'
            ? add_query_arg( array( 'apikey' => $api_key, 'lang' => 'ru_RU' ), 'https://api-maps.yandex.ru/2.1/' )
            : add_query_arg( array( 'key' => $api_key, 'language' => 'ru' ), 'https://maps.googleapis.com/maps/api/js' );
        wp_enqueue_script( 'realty-admin-map-api', $url, array(), null, true );
        $dependencies[] = 'realty-admin-map-api';
    }

    $path = '/inc/admin/assets/js/property-location-map.js';
    wp_enqueue_script( 'realty-property-location-map', get_template_directory_uri() . $path, $dependencies, filemtime( get_template_directory() . $path ), true );
    wp_localize_script( 'realty-property-location-map', 'RealtyPropertyLocationMap', array(
        'provider' => $provider,
        'configured' => $provider === 'osm' || $api_key !== '',
        'photonUrl' => get_option( 'realty_osm_photon_url', 'https://photon.komoot.io' ),
        'center' => array(
            (float) get_option( 'realty_default_lat', 55.7558 ),
            (float) get_option( 'realty_default_lng', 37.6173 ),
        ),
        'zoom' => (int) get_option( 'realty_map_zoom', 12 ),
    ) );
}
add_action( 'admin_enqueue_scripts', 'realty_enqueue_property_location_map' );

/**
 * Добавляет карту после существующей строки долготы Pods.
 */
function realty_render_property_location_map( $post, $field, $pod ) {
    if ( $post->post_type !== 'property' || ! $pod || ! $pod->fields( 'address' ) || ! $pod->fields( 'latitude' ) ) {
        return;
    }

    $number_field = PodsForm::field_loader( 'number' );
    $formats = array(
        'latitude' => $number_field->get_number_format_args( $pod->fields( 'latitude' ) ),
        'longitude' => $number_field->get_number_format_args( $field ),
    );
    ?>
    <tr id="realty-property-location-map-row">
        <th scope="row">Местоположение на карте</th>
        <td>
            <div id="realty-property-location-map" data-formats="<?php echo esc_attr( wp_json_encode( $formats ) ); ?>">
                <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">
                    <input type="search" id="realty-property-location-search" class="regular-text" style="flex:1;min-width:0;max-width:100%" placeholder="Город, улица, номер дома" aria-label="Поиск адреса на карте" />
                    <button type="button" class="button" id="realty-property-location-find" disabled>Найти адрес</button>
                </div>
                <div id="realty-property-location-results" hidden style="margin-bottom:8px"></div>
                <div id="realty-property-location-canvas" style="width:100%;height:240px;background:#f0f0f1"></div>
                <p class="description">Найдите адрес, кликните по карте или перетащите метку. Адрес и координаты заполнятся автоматически. Их также можно изменить вручную.</p>
                <p id="realty-property-location-status" role="status" aria-live="polite">Загрузка карты…</p>
            </div>
        </td>
    </tr>
    <?php
}
add_action( 'pods_meta_meta_post_post_row_longitude', 'realty_render_property_location_map', 10, 3 );
