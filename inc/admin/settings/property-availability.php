<?php
/** Native WordPress availability metabox. */
if ( ! defined( 'ABSPATH' ) ) { exit; }

add_action( 'add_meta_boxes_property', function() {
    add_meta_box( 'realty-availability', 'Календарь доступности', 'realty_render_availability', 'property', 'normal', 'high' );
} );

function realty_render_availability( $post ) {
    if ( $post->post_status === 'auto-draft' ) {
        echo '<p>Сохраните объект, чтобы управлять доступностью.</p>';
        return;
    }
    ?>
    <div id="realty-availability-calendar" data-id="<?php echo esc_attr( $post->ID ); ?>" data-nonce="<?php echo esc_attr( wp_create_nonce( 'realty_availability_' . $post->ID ) ); ?>" data-today="<?php echo esc_attr( current_time( 'Y-m-d' ) ); ?>">
        <div class="ra-layout">
            <section class="ra-calendar" aria-label="Календарь">
                <div class="ra-header">
                    <strong class="ra-month" data-month aria-live="polite"></strong>
                    <div class="ra-navigation">
                        <button type="button" class="ra-button ra-nav" data-prev aria-label="Предыдущий месяц"><span class="dashicons dashicons-arrow-left-alt2" aria-hidden="true"></span></button>
                        <button type="button" class="ra-button" data-today-button>Сегодня</button>
                        <button type="button" class="ra-button ra-nav" data-next aria-label="Следующий месяц"><span class="dashicons dashicons-arrow-right-alt2" aria-hidden="true"></span></button>
                    </div>
                </div>
                <div class="ra-grid" data-grid></div>
                <div class="ra-legend" aria-label="Статусы дат">
                    <span class="ra-free"><i></i>Свободно</span><span class="ra-booked"><i></i>Забронировано</span><span class="ra-pending"><i></i>Ожидает подтверждения</span><span class="ra-manual"><i></i>Закрыто вручную</span>
                </div>
                <div class="ra-month-summary" data-summary></div>
            </section>
            <section class="ra-sidebar" aria-label="Управление блокировками">
                <div class="ra-panel-heading"><span class="dashicons dashicons-calendar-alt" aria-hidden="true"></span><h3>Заблокировать даты</h3></div>
                <p class="ra-hint" data-instruction>Нажмите на первую и последнюю ночь в календаре или укажите даты ниже.</p>
                <div class="ra-fields">
                    <label>Начало периода<input type="date" data-start></label>
                    <label>Дата освобождения<input type="date" data-end></label>
                </div>
                <div class="ra-selection-info"><span data-duration>Период не выбран</span><button type="button" class="ra-link" data-clear hidden>Сбросить</button></div>
                <button type="button" class="ra-button ra-primary" data-add disabled><span class="dashicons dashicons-lock" aria-hidden="true"></span>Заблокировать период</button>
                <p class="ra-status" role="status" aria-live="polite" data-status></p>
                <div class="ra-block-heading"><h3>Ручные блокировки</h3><span data-block-count class="ra-count">0</span></div>
                <div data-blocks class="ra-blocks"></div>
            </section>
        </div>
    </div>
    <?php
}

add_action( 'admin_enqueue_scripts', function( $hook ) {
    $screen = get_current_screen();
    if ( ! $screen || $screen->post_type !== 'property' || ! in_array( $hook, array( 'post.php', 'post-new.php' ), true ) ) { return; }
    foreach ( array( 'js' => 'js/property-availability.js', 'css' => 'css/property-availability.css' ) as $type => $file ) {
        $path = '/inc/admin/assets/' . $file;
        $version = filemtime( get_template_directory() . $path );
        if ( $type === 'js' ) { wp_enqueue_script( 'realty-availability', get_template_directory_uri() . $path, array(), $version, true ); }
        else { wp_enqueue_style( 'realty-availability', get_template_directory_uri() . $path, array(), $version ); }
    }
} );

function realty_ajax_admin_availability() {
    $id = absint( $_POST['property_id'] ?? 0 );
    if ( ! $id || get_post_type( $id ) !== 'property' || ! current_user_can( 'edit_post', $id ) || ! check_ajax_referer( 'realty_availability_' . $id, 'nonce', false ) ) {
        wp_send_json_error( array( 'message' => 'Недостаточно прав.' ), 403 );
    }
    $operation = sanitize_key( $_POST['operation'] ?? 'read' );
    if ( ! in_array( $operation, array( 'read', 'add', 'remove' ), true ) ) { wp_send_json_error( array( 'message' => 'Неизвестная операция.' ), 400 ); }
    if ( $operation !== 'read' ) {
        if ( ! realty_acquire_booking_lock( $id ) ) { wp_send_json_error( array( 'message' => 'Повторите попытку.' ), 409 ); }
        wp_cache_delete( $id, 'post_meta' );
        $blocks = realty_manual_blocks( $id );
        if ( $operation === 'add' ) {
            $start = sanitize_text_field( wp_unslash( $_POST['start'] ?? '' ) );
            $end = sanitize_text_field( wp_unslash( $_POST['end'] ?? '' ) );
            if ( ! realty_booking_valid_date( $start ) || ! realty_booking_valid_date( $end ) || $start >= $end || $start < current_time( 'Y-m-d' ) ) {
                wp_send_json_error( array( 'message' => 'Укажите корректный будущий период.' ), 400 );
            }
            if ( realty_property_unavailable( $id, $start, $end ) ) { wp_send_json_error( array( 'message' => 'Период пересекается с блокировкой или бронированием.' ), 409 ); }
            $blocks[] = array( 'id' => wp_generate_uuid4(), 'start' => $start, 'end' => $end );
        } else {
            $block_id = sanitize_text_field( wp_unslash( $_POST['block_id'] ?? '' ) );
            $blocks = array_values( array_filter( $blocks, function( $block ) use ( $block_id ) { return $block['id'] !== $block_id; } ) );
        }
        if ( $blocks !== realty_manual_blocks( $id ) && ! update_post_meta( $id, '_realty_manual_blocks', $blocks ) ) {
            wp_send_json_error( array( 'message' => 'Не удалось сохранить изменения.' ), 500 );
        }
    }
    wp_send_json_success( realty_availability_intervals( $id, true ) );
}
add_action( 'wp_ajax_realty_admin_availability', 'realty_ajax_admin_availability' );

// Hide the superseded field in existing Pods installations. Its saved values are retained.
add_filter( 'pods_meta_post_fields', function( $fields, $id, $post ) {
    if ( $post->post_type === 'property' ) {
        foreach ( $fields as $key => $field ) {
            if ( $field['name'] === 'availability_dates' ) { unset( $fields[$key] ); }
        }
    }
    return $fields;
}, 10, 3 );
