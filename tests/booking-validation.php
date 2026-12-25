<?php
/**
 * Standalone regression test for booking validation, status transitions and availability.
 * Run from the theme directory with: php tests/booking-validation.php
 * This test does not connect to a database or alter WordPress records.
 */
if ( PHP_SAPI !== 'cli' ) {
    exit;
}

define( 'ABSPATH', __DIR__ );

class WP_Error {
    public $code;
    public $message;

    public function __construct( $code, $message ) {
        $this->code = $code;
        $this->message = $message;
    }
}

function is_wp_error( $value ) {
    return $value instanceof WP_Error;
}

function wp_timezone() {
    return new DateTimeZone( 'Asia/Novosibirsk' );
}

function current_time( $format ) {
    return $format === 'Y-m-d' ? '2026-12-24' : '2026-12-24 12:00:00';
}

function realty_get_guest_types_config() {
    return array(
        array( 'name' => 'adults', 'enabled' => true, 'min' => 1, 'max' => 4 ),
        array( 'name' => 'children', 'enabled' => true, 'min' => 0, 'max' => 3 ),
    );
}

function get_post_meta( $id, $key, $single = true ) {
    return $GLOBALS['realty_test_meta'][$id][$key] ?? ( $key === 'guests_count' ? 4 : '' );
}

function get_posts( $args ) {
    $GLOBALS['realty_test_query'] = $args;
    $ids = array();
    foreach ( $GLOBALS['realty_test_meta'] ?? array() as $id => $meta ) {
        if ( ($meta['post_type'] ?? '') !== $args['post_type'] || in_array( $id, $args['post__not_in'] ?? array(), true ) ) { continue; }
        if ( isset( $args['meta_key'] ) && ! isset( $meta[$args['meta_key']] ) ) { continue; }
        foreach ( $args['meta_query'] ?? array() as $clause ) {
            $value = $meta[$clause['key']] ?? '';
            $target = $clause['value'];
            switch ( $clause['compare'] ?? '=' ) {
                case 'IN': $matches = in_array( $value, $target, true ); break;
                case '<': $matches = $value < $target; break;
                case '>': $matches = $value > $target; break;
                default: $matches = $value == $target;
            }
            if ( ! $matches ) { continue 2; }
        }
        $ids[] = $id;
    }
    return $ids;
}

function add_action( $hook, $callback, $priority = 10, $accepted_args = 1 ) {
    $GLOBALS['realty_test_actions'][ $hook ] = $accepted_args;
}

function add_filter( ...$args ) {
    // Hook registration is captured only for the AJAX-action regression below.
}

require dirname( __DIR__ ) . '/inc/features/booking/booking-functions.php';
require dirname( __DIR__ ) . '/inc/features/booking/availability.php';
require dirname( __DIR__ ) . '/my/hook/hook-function.php';

$test_count = 0;
function expect( $condition, $name ) {
    global $test_count;
    if ( ! $condition ) {
        fwrite( STDERR, 'FAIL: ' . $name . PHP_EOL );
        exit( 1 );
    }
    $test_count++;
    echo 'PASS: ' . $name . PHP_EOL;
}

expect( realty_booking_valid_date( '2028-02-29' ), 'Leap day is valid' );
expect( ! realty_booking_valid_date( '2026-02-29' ), 'Non-leap day is invalid' );
expect( ! realty_booking_valid_date( array( '2026-12-24' ) ), 'Non-string date is invalid' );

$normalized = realty_validate_booking_parameters( 1, '2026-12-24', '2026-12-26', '{"adults":2}' );
expect( $normalized === array( 'adults' => 2, 'children' => 0 ), 'Guest counts are normalized' );

$invalid = array(
    'Same-day checkout' => array( '2026-12-24', '2026-12-24', array( 'adults' => 2 ) ),
    'Past check-in' => array( '2026-12-23', '2026-12-26', array( 'adults' => 2 ) ),
    'Negative guests' => array( '2026-12-24', '2026-12-26', array( 'adults' => -1 ) ),
    'Capacity exceeded' => array( '2026-12-24', '2026-12-26', array( 'adults' => 3, 'children' => 2 ) ),
    'Unknown guest type' => array( '2026-12-24', '2026-12-26', array( 'adults' => 1, 'unknown' => 1 ) ),
    'Fractional guests' => array( '2026-12-24', '2026-12-26', array( 'adults' => 1.5 ) ),
);
foreach ( $invalid as $name => $input ) {
    expect( is_wp_error( realty_validate_booking_parameters( 1, ...$input ) ), $name . ' is rejected' );
}

expect( realty_booking_transition_allowed( 'new', 'confirmed' ), 'New booking can be confirmed' );
expect( ! realty_booking_transition_allowed( 'new', 'completed' ), 'Check-in cannot be skipped' );
expect( ! realty_booking_transition_allowed( 'completed', 'confirmed' ), 'Completed bookings cannot reopen' );

realty_booking_conflict_ids( 1, '2026-12-24', '2026-12-26', 9 );
$query = $GLOBALS['realty_test_query'];
expect( $query['meta_query'][1]['compare'] === '<' && $query['meta_query'][2]['compare'] === '>', 'Date overlap is half-open' );
expect( $query['post__not_in'] === array( 9 ), 'Editing a booking excludes that booking from overlap checks' );

expect( $GLOBALS['realty_test_actions']['wp_ajax_my_cabinet_create_or_get_booking_thread'] === 0, 'WordPress AJAX hook preserves the default booking nonce action' );

$GLOBALS['realty_test_meta'] = array(
    1 => array( 'post_type' => 'property', '_realty_manual_blocks' => array( array( 'id' => 'manual', 'start' => '2026-12-27', 'end' => '2026-12-29' ) ) ),
    2 => array( 'post_type' => 'property' ),
    9 => array( 'post_type' => 'booking_request', '_property_id' => 1, '_status' => 'new', '_checkin_date' => '2026-12-24', '_checkout_date' => '2026-12-26' ),
);
expect( ! realty_property_unavailable( 1, '2026-12-24', '2026-12-26' ), 'New request leaves dates available' );
$GLOBALS['realty_test_meta'][9]['_status'] = 'confirmed';
expect( realty_property_unavailable( 1, '2026-12-24', '2026-12-26' ), 'Confirmation blocks the dates' );
expect( realty_unavailable_property_ids( '2026-12-24', '2026-12-26' ) === array( 1 ), 'Search excludes confirmed property' );
expect( ! realty_property_unavailable( 1, '2026-12-26', '2026-12-27' ), 'Checkout date remains available' );
expect( ! realty_property_unavailable( 1, '2026-12-24', '2026-12-26', 9 ), 'Editing own booking is allowed' );
expect( count( realty_availability_intervals( 1 ) ) === 2, 'Public calendar includes booking and manual block' );
$GLOBALS['realty_test_meta'][9]['_status'] = 'checkin';
expect( realty_property_unavailable( 1, '2026-12-24', '2026-12-26' ), 'Check-in keeps dates blocked' );
$GLOBALS['realty_test_meta'][9]['_status'] = 'cancelled';
expect( ! realty_property_unavailable( 1, '2026-12-24', '2026-12-26' ), 'Cancellation releases dates' );
expect( realty_unavailable_property_ids( '2026-12-24', '2026-12-26' ) === array(), 'Cancelled property returns to search' );
expect( realty_property_unavailable( 1, '2026-12-27', '2026-12-29' ), 'Manual block remains after cancellation' );
expect( realty_unavailable_property_ids( '2026-12-27', '2026-12-29' ) === array( 1 ), 'Search excludes manually blocked property' );
expect( ! realty_property_unavailable( 2, '2026-12-27', '2026-12-29' ), 'Other property is unaffected' );
expect( count( realty_availability_intervals( 1 ) ) === 1 && ! isset( realty_availability_intervals( 1 )[0]['id'] ), 'Public calendar omits cancelled booking and manual ID' );
$GLOBALS['realty_test_meta'][1]['_realty_manual_blocks'] = array();
expect( ! realty_property_unavailable( 1, '2026-12-27', '2026-12-29' ), 'Removing manual block releases dates' );
echo $test_count . ' tests passed.' . PHP_EOL;
