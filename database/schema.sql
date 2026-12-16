CREATE DATABASE IF NOT EXISTS abmatovacationhome_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE abmatovacationhome_db;

CREATE TABLE IF NOT EXISTS properties (
  id VARCHAR(64) PRIMARY KEY,
  brand_slug VARCHAR(64) NOT NULL DEFAULT 'abmatovacationhome',
  name VARCHAR(160) NOT NULL,
  city VARCHAR(120) NOT NULL,
  country VARCHAR(100) NOT NULL,
  address_line VARCHAR(255) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS property_units (
  id VARCHAR(64) PRIMARY KEY,
  property_id VARCHAR(64) NOT NULL,
  unit_code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(180) NOT NULL,
  category ENUM('Hotel Suite', 'Vacation Villa', 'Penthouse Apartment', 'Beachfront Residence') NOT NULL,
  max_guests INT NOT NULL,
  bedrooms INT NOT NULL,
  bathrooms INT NOT NULL,
  size_sqm INT NOT NULL,
  bed_type VARCHAR(100) NOT NULL,
  nightly_rate_ngn BIGINT NOT NULL,
  cleaning_fee_ngn BIGINT NOT NULL DEFAULT 0,
  service_fee_rate DECIMAL(5,4) NOT NULL DEFAULT 0.1000,
  rating DECIMAL(3,2) NOT NULL DEFAULT 5.00,
  review_count INT NOT NULL DEFAULT 0,
  is_instant_book TINYINT(1) NOT NULL DEFAULT 1,
  hero_image VARCHAR(255) NOT NULL,
  description TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_units_property FOREIGN KEY (property_id) REFERENCES properties(id)
);

CREATE TABLE IF NOT EXISTS bookings (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  booking_reference VARCHAR(40) NOT NULL UNIQUE,
  unit_id VARCHAR(64) NOT NULL,
  guest_full_name VARCHAR(160) NOT NULL,
  guest_email VARCHAR(180) NOT NULL,
  guest_phone VARCHAR(50) NOT NULL,
  guest_country VARCHAR(100) NOT NULL DEFAULT 'Nigeria',
  special_requests TEXT NULL,
  check_in DATE NOT NULL,
  check_out DATE NOT NULL,
  nights INT NOT NULL,
  guests INT NOT NULL,
  nightly_subtotal_ngn BIGINT NOT NULL,
  cleaning_fee_ngn BIGINT NOT NULL,
  service_fee_ngn BIGINT NOT NULL,
  tax_ngn BIGINT NOT NULL,
  total_amount_ngn BIGINT NOT NULL,
  display_currency VARCHAR(8) NOT NULL DEFAULT 'NGN',
  status ENUM('PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED', 'COMPLETED') NOT NULL DEFAULT 'PENDING_PAYMENT',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_bookings_unit FOREIGN KEY (unit_id) REFERENCES property_units(id),
  INDEX idx_bookings_unit_dates (unit_id, check_in, check_out),
  INDEX idx_bookings_status (status)
);

CREATE TABLE IF NOT EXISTS payment_transactions (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT NOT NULL,
  payment_reference VARCHAR(100) NOT NULL UNIQUE,
  gateway ENUM('Paystack', 'Flutterwave', 'Stripe') NOT NULL,
  currency VARCHAR(8) NOT NULL DEFAULT 'NGN',
  amount_ngn BIGINT NOT NULL,
  charged_amount DECIMAL(14,2) NOT NULL,
  gateway_status VARCHAR(40) NOT NULL DEFAULT 'SUCCESS',
  raw_payload JSON NULL,
  paid_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_payments_booking FOREIGN KEY (booking_id) REFERENCES bookings(id)
);