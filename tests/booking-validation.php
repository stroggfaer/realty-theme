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
    return $key === 'guests_count' ? 4 : '';
}

function get_posts( $args ) {
    $GLOBALS['realty_test_query'] = $args;
    return array();
}

function add_action( $hook, $callback, $priority = 10, $accepted_args = 1 ) {
    $GLOBALS['realty_test_actions'][ $hook ] = $accepted_args;
}

function add_filter( ...$args ) {
    // Hook registration is captured only for the AJAX-action regression below.
}

require dirname( __DIR__ ) . '/inc/features/booking/booking-functions.php';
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

echo $test_count . ' tests passed.' . PHP_EOL;
