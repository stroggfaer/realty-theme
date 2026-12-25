<?php
/** Availability intervals use [start, end): checkout day remains available. */
if ( ! defined( 'ABSPATH' ) ) { exit; }

function realty_manual_blocks( $property_id ) {
    $blocks = get_post_meta( $property_id, '_realty_manual_blocks', true );
    return is_array( $blocks ) ? $blocks : array();
}

function realty_dates_overlap( $start, $end, $other_start, $other_end ) {
    return $start < $other_end && $end > $other_start;
}

function realty_manual_conflict( $property_id, $start, $end ) {
    foreach ( realty_manual_blocks( $property_id ) as $block ) {
        if ( realty_dates_overlap( $start, $end, $block['start'], $block['end'] ) ) { return true; }
    }
    return false;
}

function realty_property_unavailable( $property_id, $start, $end, $exclude_id = 0 ) {
    return realty_manual_conflict( $property_id, $start, $end ) ||
        ! empty( realty_booking_conflict_ids( $property_id, $start, $end, $exclude_id ) );
}

function realty_unavailable_property_ids( $start, $end ) {
    $ids = array();
    foreach ( realty_booking_conflict_ids( 0, $start, $end ) as $id ) {
        $ids[] = (int) get_post_meta( $id, '_property_id', true );
    }
    $properties = get_posts( array(
        'post_type' => 'property', 'post_status' => 'publish', 'numberposts' => -1,
        'fields' => 'ids', 'meta_key' => '_realty_manual_blocks',
    ) );
    foreach ( $properties as $id ) {
        if ( realty_manual_conflict( $id, $start, $end ) ) { $ids[] = (int) $id; }
    }
    return array_values( array_unique( array_filter( $ids ) ) );
}

function realty_availability_intervals( $property_id, $admin = false ) {
    $intervals = array();
    foreach ( realty_manual_blocks( $property_id ) as $block ) {
        $intervals[] = array_merge( $admin ? $block : array_intersect_key( $block, array_flip( array( 'start', 'end' ) ) ), array( 'type' => 'manual' ) );
    }
    $ids = get_posts( array(
        'post_type' => 'booking_request', 'post_status' => 'publish', 'numberposts' => -1, 'fields' => 'ids',
        'meta_query' => array(
            array( 'key' => '_property_id', 'value' => $property_id ),
            array( 'key' => '_status', 'value' => $admin ? array( 'confirmed', 'checkin', 'new', 'in_progress' ) : array( 'confirmed', 'checkin' ), 'compare' => 'IN' ),
            array( 'key' => '_checkout_date', 'value' => current_time( 'Y-m-d' ), 'compare' => '>', 'type' => 'DATE' ),
        ),
    ) );
    foreach ( $ids as $id ) {
        $start = get_post_meta( $id, '_checkin_date', true );
        $end = get_post_meta( $id, '_checkout_date', true );
        if ( ! realty_booking_valid_date( $start ) || ! realty_booking_valid_date( $end ) || $start >= $end ) { continue; }
        $status = get_post_meta( $id, '_status', true );
        $intervals[] = array( 'start' => $start, 'end' => $end, 'type' => in_array( $status, array( 'confirmed', 'checkin' ), true ) ? 'booked' : 'pending' );
    }
    return $intervals;
}

function realty_ajax_public_availability() {
    $id = absint( $_GET['property_id'] ?? 0 );
    if ( get_post_type( $id ) !== 'property' || get_post_status( $id ) !== 'publish' ) { wp_send_json_error( null, 404 ); }
    nocache_headers();
    wp_send_json_success( realty_availability_intervals( $id ) );
}
add_action( 'wp_ajax_realty_availability', 'realty_ajax_public_availability' );
add_action( 'wp_ajax_nopriv_realty_availability', 'realty_ajax_public_availability' );
