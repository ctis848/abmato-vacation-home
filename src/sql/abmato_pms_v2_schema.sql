-- MySQL dump 10.13  Distrib 8.0.43, for Win64 (x86_64)
--
-- Host: 127.0.0.1    Database: abmato_pms_v2
-- ------------------------------------------------------
-- Server version	8.4.13

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

--
-- Table structure for table `audit_logs`
--

DROP TABLE IF EXISTS `audit_logs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `audit_logs` (
  `id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `actor_email` varchar(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `actor_role` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `action` varchar(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `entity_type` enum('STAFF','INVENTORY','BOOKING','PROPERTY','AUTH') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `entity_id` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `details` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ten_abmato',
  PRIMARY KEY (`id`),
  KEY `IX_audit_logs_entity` (`entity_type`,`created_at`),
  KEY `idx_audit_logs_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `audit_logs`
--

LOCK TABLES `audit_logs` WRITE;
/*!40000 ALTER TABLE `audit_logs` DISABLE KEYS */;
INSERT INTO `audit_logs` VALUES ('AUD-1797060607815-138','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 08:30:07','ten_abmato'),('AUD-1797060712080-549','superadmin@abmatos.com','SUPER_ADMIN','PROPERTY_UNIT_UPDATED','PROPERTY','ABM-ABJ-101','Updated Abmato Abuja — Room 101 (Abuja) nightly rate to ₦50,000.','2026-12-12 08:31:52','ten_abmato'),('AUD-1797063496618-149','info@ctistech.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','info@ctistech.com','Failed login attempt for info@ctistech.com.','2026-12-12 09:18:16','ten_abmato'),('AUD-1797063662063-412','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 09:21:02','ten_abmato'),('AUD-1797066644336-313','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 10:10:44','ten_abmato'),('AUD-1797066728969-917','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 10:12:09','ten_abmato'),('AUD-1797066782016-736','reception@abmatos.com','RECEPTIONIST','STAFF_LOGIN_SUCCESS','AUTH','STF-REC-001','Front Desk Receptionist (RECEPTIONIST) logged into Abmato portal.','2026-12-12 10:13:02','ten_abmato'),('AUD-1797067803904-298','reception@abmatos.com','RECEPTIONIST','STAFF_LOGIN_SUCCESS','AUTH','STF-REC-001','Front Desk Receptionist (RECEPTIONIST) logged into Abmato portal.','2026-12-12 10:30:03','ten_abmato'),('AUD-1797067826176-416','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 10:30:26','ten_abmato'),('AUD-1797068064918-601','reception@abmatos.com','RECEPTIONIST','STAFF_LOGIN_SUCCESS','AUTH','STF-REC-001','Front Desk Receptionist (RECEPTIONIST) logged into Abmato portal.','2026-12-12 10:34:24','ten_abmato'),('AUD-1797068267757-556','reception@abmatos.com','RECEPTIONIST','STAFF_LOGIN_SUCCESS','AUTH','STF-REC-001','Front Desk Receptionist (RECEPTIONIST) logged into Abmato portal.','2026-12-12 10:37:47','ten_abmato'),('AUD-1797068288555-507','reception@abmatos.com','RECEPTIONIST','RBAC_DENIED_PERMISSION_CONFIG','STAFF','RECEPTIONIST','Blocked permission matrix update by role RECEPTIONIST. Only SUPER_ADMIN can configure user permission levels.','2026-12-12 10:38:08','ten_abmato'),('AUD-1797068385723-617','reception@abmatos.com','RECEPTIONIST','RBAC_DENIED_CREATE_STAFF','STAFF','reception@abmatos.com','Blocked staff creation attempt by role RECEPTIONIST.','2026-12-12 10:39:45','ten_abmato'),('AUD-1797068412843-139','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 10:40:12','ten_abmato'),('AUD-1797068509234-831','superadmin@abmatos.com','SUPER_ADMIN','STAFF_USER_CREATED','STAFF','STF-1797068509157-761','Created RECEPTIONIST account for ifei@abmatos.com (ife@abmatos.com) assigned to Abuja.','2026-12-12 10:41:49','ten_abmato'),('AUD-1797068589890-400','ifei@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ifei@abmatos.com','Failed login attempt for ifei@abmatos.com.','2026-12-12 10:43:09','ten_abmato'),('AUD-1797068595444-881','ife@abmatos.com','RECEPTIONIST','STAFF_LOGIN_SUCCESS','AUTH','STF-1797068509157-761','ifei@abmatos.com (RECEPTIONIST) logged into Abmato portal.','2026-12-12 10:43:15','ten_abmato'),('AUD-1797069517415-464','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 10:58:37','ten_abmato'),('AUD-1797070258236-624','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 11:11:01','ten_abmato'),('AUD-1797070315105-546','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 11:11:55','ten_abmato'),('AUD-1797070881990-888','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 11:21:22','ten_abmato'),('AUD-1797073016491-663','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 11:56:56','ten_abmato'),('AUD-1797073183142-179','ife@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ife@abmatos.com','Failed login attempt for ife@abmatos.com.','2026-12-12 11:59:43','ten_abmato'),('AUD-1797073188592-287','ife@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ife@abmatos.com','Failed login attempt for ife@abmatos.com.','2026-12-12 11:59:48','ten_abmato'),('AUD-1797073199246-837','ife@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ife@abmatos.com','Failed login attempt for ife@abmatos.com.','2026-12-12 11:59:59','ten_abmato'),('AUD-1797073200273-567','ife@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ife@abmatos.com','Failed login attempt for ife@abmatos.com.','2026-12-12 12:00:00','ten_abmato'),('AUD-1797073210339-235','ife@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ife@abmatos.com','Failed login attempt for ife@abmatos.com.','2026-12-12 12:00:10','ten_abmato'),('AUD-1797073228394-513','ife@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ife@abmatos.com','Failed login attempt for ife@abmatos.com.','2026-12-12 12:00:28','ten_abmato'),('AUD-1797075696653-787','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 12:41:36','ten_abmato'),('AUD-1797091120970-645','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 16:58:41','ten_abmato'),('AUD-1797098693909-291','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 19:04:53','ten_abmato'),('AUD-1797098755052-314','superadmin@abmatos.com','SUPER_ADMIN','PROPERTY_UNIT_UPDATED','PROPERTY','ABM-ABJ-101','Updated Abmato Abuja — Room 101 (Abuja) nightly rate to ₦50,000.','2026-12-12 19:05:55','ten_abmato'),('AUD-1797098799834-177','superadmin@abmatos.com','SUPER_ADMIN','PROPERTY_UNIT_UPDATED','PROPERTY','ABM-ABJ-102','Updated Abmato Abuja — Room 102 (Abuja) nightly rate to ₦50,000.','2026-12-12 19:06:39','ten_abmato'),('AUD-1797098821218-349','superadmin@abmatos.com','SUPER_ADMIN','PROPERTY_UNIT_UPDATED','PROPERTY','ABM-ABJ-103','Updated Abmato Abuja — Room 103 (Abuja) nightly rate to ₦50,000.','2026-12-12 19:07:01','ten_abmato'),('AUD-1797099454483-595','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 19:17:34','ten_abmato'),('AUD-1797099777234-688','ife@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ife@abmatos.com','Failed login attempt for ife@abmatos.com.','2026-12-12 19:22:57','ten_abmato'),('AUD-1797099793024-260','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 19:23:13','ten_abmato'),('AUD-1797099961793-879','ifei@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ifei@abmatos.com','Failed login attempt for ifei@abmatos.com.','2026-12-12 19:26:01','ten_abmato'),('AUD-1797099980758-916','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 19:26:20','ten_abmato'),('AUD-1797100024939-543','superadmin@abmatos.com','SUPER_ADMIN','STAFF_USER_CREATED','STAFF','STF-1797100024859-593','Created ADMIN account for ife@abmatos.com (ife@abmatos.com) assigned to Abuja.','2026-12-12 19:27:04','ten_abmato'),('AUD-1797100052382-147','ife@abmatos.com','ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-1797100024859-593','ife@abmatos.com (ADMIN) logged into Abmato portal.','2026-12-12 19:27:32','ten_abmato'),('AUD-1797100104881-243','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-12 19:28:24','ten_abmato'),('AUD-1797246310916-285','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-14 12:05:11','ten_abmato'),('AUD-1797246840808-148','superadmin@abmatos.com','SUPER_ADMIN','PROPERTY_UNIT_UPDATED','PROPERTY','ABM-ABJ-101','Updated Abmato Abuja - Room 101 (Abuja) nightly rate to ₦50,000.','2026-12-14 12:14:00','ten_abmato'),('AUD-1797249084398-775','ife@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ife@abmatos.com','Failed login attempt for ife@abmatos.com.','2026-12-14 12:51:24','ten_abmato'),('AUD-1797249090358-398','ife@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ife@abmatos.com','Failed login attempt for ife@abmatos.com.','2026-12-14 12:51:30','ten_abmato'),('AUD-1797249099803-831','ifei@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ifei@abmatos.com','Failed login attempt for ifei@abmatos.com.','2026-12-14 12:51:39','ten_abmato'),('AUD-1797249109759-747','ife@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ife@abmatos.com','Failed login attempt for ife@abmatos.com.','2026-12-14 12:51:49','ten_abmato'),('AUD-1797249125217-275','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-14 12:52:05','ten_abmato'),('AUD-1797249239385-740','superadmin@abmatos.com','SUPER_ADMIN','STAFF_USER_CREATED','STAFF','STF-1797249239354-987','Created ADMIN account for abmatoabujamanager@abmatos.com (abmatoabujamanager@abmatos.com) assigned to Abuja.','2026-12-14 12:53:59','ten_abmato'),('AUD-1797249272397-413','abmatoabujamanager@abmatos.com','ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-1797249239354-987','abmatoabujamanager@abmatos.com (ADMIN) logged into Abmato portal.','2026-12-14 12:54:32','ten_abmato'),('AUD-1797252023098-430','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-14 13:40:23','ten_abmato'),('AUD-1797253332902-454','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-14 14:02:12','ten_abmato'),('AUD-1797253936086-700','abmatoabujamanager@abmatos.com','ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-1797249239354-987','abmatoabujamanager@abmatos.com (ADMIN) logged into Abmato portal.','2026-12-14 14:12:16','ten_abmato'),('AUD-1797254145701-141','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-14 14:15:45','ten_abmato'),('AUD-1797255285914-897','superadmin@abmatos.com','SUPER_ADMIN','INVENTORY_ITEM_ADDED','INVENTORY','ABJ','Added Tishel Paper (10 units) in Abuja.','2026-12-14 14:34:45','ten_abmato'),('AUD-1797255297326-986','superadmin@abmatos.com','SUPER_ADMIN','INVENTORY_UPDATED','INVENTORY','ABJ','Updated Tishel Paper (Abuja) stock to 0 units.','2026-12-14 14:34:57','ten_abmato'),('AUD-1797264960893-392','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-14 17:16:00','ten_abmato'),('AUD-1797265032329-313','abmatoabujamanager@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','abmatoabujamanager@abmatos.com','Failed login attempt for abmatoabujamanager@abmatos.com.','2026-12-14 17:17:12','ten_abmato'),('AUD-1797265034970-599','abmatoabujamanager@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','abmatoabujamanager@abmatos.com','Failed login attempt for abmatoabujamanager@abmatos.com.','2026-12-14 17:17:14','ten_abmato'),('AUD-1797265040361-525','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-14 17:17:20','ten_abmato'),('AUD-1797265427640-360','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-14 17:23:47','ten_abmato'),('AUD-1797269877605-604','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-14 18:37:57','ten_abmato'),('AUD-1797270096913-995','superadmin@abmatos.com','SUPER_ADMIN','SERVICE_STATUS_UPDATED','BOOKING','SRV-2026-8402','Updated Bar ticket SRV-2026-8402 (Abuja) to PREPARING.','2026-12-14 18:41:36','ten_abmato'),('AUD-1797270111737-988','superadmin@abmatos.com','SUPER_ADMIN','SERVICE_STATUS_UPDATED','BOOKING','SRV-2026-8401','Updated Kitchen ticket SRV-2026-8401 (Ogbomoso) to DELIVERED.','2026-12-14 18:41:51','ten_abmato'),('AUD-1797270116654-346','superadmin@abmatos.com','SUPER_ADMIN','SERVICE_STATUS_UPDATED','BOOKING','SRV-2026-8402','Updated Bar ticket SRV-2026-8402 (Abuja) to DELIVERED.','2026-12-14 18:41:56','ten_abmato'),('AUD-1797270331968-770','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','RECEPTIONIST','Updated RECEPTIONIST permissions to: EDIT_DISCOUNT, MANAGE_SERVICE_REQUESTS, EDIT_UNIT_PRICE, MANAGE_PROPERTIES, MANAGE_FX_RATES.','2026-12-14 18:45:31','ten_abmato'),('AUD-1797270358234-591','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','KITCHEN_BAR_STAFF','Updated KITCHEN_BAR_STAFF permissions to: EDIT_DISCOUNT, EDIT_ROOM_PRICE, EDIT_UNIT_PRICE, MANAGE_SERVICE_REQUESTS.','2026-12-14 18:45:58','ten_abmato'),('AUD-1797270368050-168','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','HOUSEKEEPING','Updated HOUSEKEEPING permissions to: EDIT_ROOM_PRICE, EDIT_UNIT_PRICE, EDIT_DISCOUNT.','2026-12-14 18:46:08','ten_abmato'),('AUD-1797270388312-355','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT, VIEW_AUDIT_LOGS, MANAGE_PROPERTIES, MANAGE_SERVICE_REQUESTS, MANAGE_INVENTORY, MANAGE_FX_RATES.','2026-12-14 18:46:28','ten_abmato'),('AUD-1797270415661-740','abmatoabujamanager@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','abmatoabujamanager@abmatos.com','Failed login attempt for abmatoabujamanager@abmatos.com.','2026-12-14 18:46:55','ten_abmato'),('AUD-1797270417250-755','abmatoabujamanager@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','abmatoabujamanager@abmatos.com','Failed login attempt for abmatoabujamanager@abmatos.com.','2026-12-14 18:46:57','ten_abmato'),('AUD-1797270422005-202','abmatoabujamanager@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','abmatoabujamanager@abmatos.com','Failed login attempt for abmatoabujamanager@abmatos.com.','2026-12-14 18:47:02','ten_abmato'),('AUD-1797270426025-433','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-14 18:47:06','ten_abmato'),('AUD-1797270492537-652','abmatoabujamanager@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','abmatoabujamanager@abmatos.com','Failed login attempt for abmatoabujamanager@abmatos.com.','2026-12-14 18:48:12','ten_abmato'),('AUD-1797270493779-923','abmatoabujamanager@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','abmatoabujamanager@abmatos.com','Failed login attempt for abmatoabujamanager@abmatos.com.','2026-12-14 18:48:13','ten_abmato'),('AUD-1797270497993-295','abmatoabujamanager@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','abmatoabujamanager@abmatos.com','Failed login attempt for abmatoabujamanager@abmatos.com.','2026-12-14 18:48:18','ten_abmato'),('AUD-1797270507988-390','abmatoabujamanager@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','abmatoabujamanager@abmatos.com','Failed login attempt for abmatoabujamanager@abmatos.com.','2026-12-14 18:48:27','ten_abmato'),('AUD-1797270508896-250','abmatoabujamanager@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','abmatoabujamanager@abmatos.com','Failed login attempt for abmatoabujamanager@abmatos.com.','2026-12-14 18:48:28','ten_abmato'),('AUD-1797270527625-838','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-14 18:48:47','ten_abmato'),('AUD-1797270642561-859','abmatoabujamanager@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','abmatoabujamanager@abmatos.com','Failed login attempt for abmatoabujamanager@abmatos.com.','2026-12-14 18:50:42','ten_abmato'),('AUD-1797270665847-840','abmatoabujamanager@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','abmatoabujamanager@abmatos.com','Failed login attempt for abmatoabujamanager@abmatos.com.','2026-12-14 18:51:05','ten_abmato'),('AUD-1797270666639-634','abmatoabujamanager@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','abmatoabujamanager@abmatos.com','Failed login attempt for abmatoabujamanager@abmatos.com.','2026-12-14 18:51:06','ten_abmato'),('AUD-1797270684362-536','abmatoabujamanager@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','abmatoabujamanager@abmatos.com','Failed login attempt for abmatoabujamanager@abmatos.com.','2026-12-14 18:51:24','ten_abmato'),('AUD-1797270709627-847','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-14 18:51:49','ten_abmato'),('AUD-1797270839031-143','ife@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ife@abmatos.com','Failed login attempt for ife@abmatos.com.','2026-12-14 18:53:59','ten_abmato'),('AUD-1797270842205-616','ife@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ife@abmatos.com','Failed login attempt for ife@abmatos.com.','2026-12-14 18:54:02','ten_abmato'),('AUD-1797270842926-509','ife@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ife@abmatos.com','Failed login attempt for ife@abmatos.com.','2026-12-14 18:54:02','ten_abmato'),('AUD-1797271808614-246','ife@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ife@abmatos.com','Failed login attempt for ife@abmatos.com.','2026-12-14 19:10:08','ten_abmato'),('AUD-1797271810029-170','ife@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','ife@abmatos.com','Failed login attempt for ife@abmatos.com.','2026-12-14 19:10:10','ten_abmato'),('AUD-1797271814779-255','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-14 19:10:14','ten_abmato'),('AUD-1797271827008-480','superadmin@abmatos.com','SUPER_ADMIN','STAFF_USER_DELETED','STAFF','STF-1797068509157-761','Deleted staff account STF-1797068509157-761.','2026-12-14 19:10:27','ten_abmato'),('AUD-1797271828345-712','superadmin@abmatos.com','SUPER_ADMIN','STAFF_USER_DELETED','STAFF','STF-1797249239354-987','Deleted staff account STF-1797249239354-987.','2026-12-14 19:10:28','ten_abmato'),('AUD-1797271889905-632','superadmin@abmatos.com','SUPER_ADMIN','STAFF_PASSWORD_UPDATED','STAFF','STF-1797068509157-761','Updated staff account ife@abmatos.com (ADMIN • Abuja).','2026-12-14 19:11:29','ten_abmato'),('AUD-1797271906825-697','ife@abmatos.com','ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-1797068509157-761','ife@abmatos.com (ADMIN) logged into Abmato portal.','2026-12-14 19:11:46','ten_abmato'),('AUD-1797347874397-521','superadmin@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','superadmin@abmatos.com','Failed login attempt for superadmin@abmatos.com.','2026-12-15 16:17:54','ten_abmato'),('AUD-1797348036744-690','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-15 16:20:36','ten_abmato'),('AUD-1797349061103-954','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-15 16:37:41','ten_abmato'),('AUD-1797349136973-324','ife@abmatos.com','ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-1797068509157-761','ife@abmatos.com (ADMIN) logged into Abmato portal.','2026-12-15 16:38:56','ten_abmato'),('AUD-1797349163911-540','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-15 16:39:23','ten_abmato'),('AUD-1797352989449-775','ife@abmatos.com','ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-1797068509157-761','ife@abmatos.com (ADMIN) logged into Abmato portal.','2026-12-15 17:43:09','ten_abmato'),('AUD-1797353337599-271','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-15 17:48:57','ten_abmato'),('AUD-1797353433883-207','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: MANAGE_PROPERTIES, EDIT_DISCOUNT, EDIT_ROOM_PRICE, EDIT_UNIT_PRICE, MANAGE_FX_RATES, MANAGE_SERVICE_REQUESTS.','2026-12-15 17:50:33','ten_abmato'),('AUD-1797353467622-281','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','RECEPTIONIST','Updated RECEPTIONIST permissions to: EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT, MANAGE_SERVICE_REQUESTS, MANAGE_PROPERTIES, MANAGE_FX_RATES.','2026-12-15 17:51:07','ten_abmato'),('AUD-1797353486781-172','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','KITCHEN_BAR_STAFF','Updated KITCHEN_BAR_STAFF permissions to: EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT, MANAGE_SERVICE_REQUESTS.','2026-12-15 17:51:26','ten_abmato'),('AUD-1797353495428-536','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','HOUSEKEEPING','Updated HOUSEKEEPING permissions to: EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT.','2026-12-15 17:51:35','ten_abmato'),('AUD-1797353507702-225','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-15 17:51:47','ten_abmato'),('AUD-1797353543977-914','ife@abmatos.com','ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-1797068509157-761','ife@abmatos.com (ADMIN) logged into Abmato portal.','2026-12-15 17:52:23','ten_abmato'),('AUD-1797353607755-102','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-15 17:53:27','ten_abmato'),('AUD-1797353633028-384','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: MANAGE_FX_RATES, MANAGE_SERVICE_REQUESTS, EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT.','2026-12-15 17:53:53','ten_abmato'),('AUD-1797353635550-717','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: MANAGE_FX_RATES, MANAGE_SERVICE_REQUESTS, EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT.','2026-12-15 17:53:55','ten_abmato'),('AUD-1797353636830-950','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: MANAGE_FX_RATES, MANAGE_SERVICE_REQUESTS, EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT.','2026-12-15 17:53:56','ten_abmato'),('AUD-1797353644543-520','ife@abmatos.com','ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-1797068509157-761','ife@abmatos.com (ADMIN) logged into Abmato portal.','2026-12-15 17:54:04','ten_abmato'),('AUD-1797353864274-356','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-15 17:57:44','ten_abmato'),('AUD-1797355126074-880','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-15 18:18:46','ten_abmato'),('AUD-1797355158246-296','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT, MANAGE_SERVICE_REQUESTS, MANAGE_INVENTORY.','2026-12-15 18:19:18','ten_abmato'),('AUD-1797359486249-143','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: MANAGE_INVENTORY, MANAGE_SERVICE_REQUESTS, EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT.','2026-12-15 19:31:26','ten_abmato'),('AUD-1797359514804-430','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: MANAGE_INVENTORY, MANAGE_SERVICE_REQUESTS, EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT.','2026-12-15 19:31:54','ten_abmato'),('AUD-1797359608158-241','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','RECEPTIONIST','Updated RECEPTIONIST permissions to: EDIT_UNIT_PRICE, EDIT_DISCOUNT, MANAGE_SERVICE_REQUESTS.','2026-12-15 19:33:28','ten_abmato'),('AUD-1797360743087-499','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: MANAGE_INVENTORY, MANAGE_SERVICE_REQUESTS, EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT.','2026-12-15 19:52:23','ten_abmato'),('AUD-1797360745456-197','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: MANAGE_INVENTORY, MANAGE_SERVICE_REQUESTS, EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT.','2026-12-15 19:52:25','ten_abmato'),('AUD-1797360892648-444','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: MANAGE_INVENTORY, MANAGE_SERVICE_REQUESTS, EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT.','2026-12-15 19:54:52','ten_abmato'),('AUD-1797362166001-217','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: MANAGE_INVENTORY, MANAGE_SERVICE_REQUESTS, EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT.','2026-12-15 20:16:06','ten_abmato'),('AUD-1797362169928-309','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: MANAGE_INVENTORY, MANAGE_SERVICE_REQUESTS, EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT.','2026-12-15 20:16:09','ten_abmato'),('AUD-1797362712241-640','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-15 20:25:12','ten_abmato'),('AUD-1797363022075-896','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-15 20:30:22','ten_abmato'),('AUD-1797363123015-403','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: NONE.','2026-12-15 20:32:03','ten_abmato'),('AUD-1797363149376-706','ife@abmatos.com','ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-1797068509157-761','ife@abmatos.com (ADMIN) logged into Abmato portal.','2026-12-15 20:32:29','ten_abmato'),('AUD-1797408654784-774','ife@abmatos.com','ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-1797068509157-761','ife@abmatos.com (ADMIN) logged into Abmato portal.','2026-12-16 09:10:54','ten_abmato'),('AUD-1797408940894-665','ife@abmatos.com','ADMIN','RBAC_DENIED_FX_RATES','PROPERTY','FX-RATES','Blocked FX rate update attempt by role ADMIN.','2026-12-16 09:15:40','ten_abmato'),('AUD-1797410053079-546','ife@abmatos.com','ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-1797068509157-761','ife@abmatos.com (ADMIN) logged into Abmato portal.','2026-12-16 09:34:13','ten_abmato'),('AUD-1797410181189-203','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-16 09:36:21','ten_abmato'),('AUD-1797410833421-396','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-16 09:47:13','ten_abmato'),('AUD-1797413141293-133','ife@abmatos.com','ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-1797068509157-761','ife@abmatos.com (ADMIN) logged into Abmato portal.','2026-12-16 10:25:41','ten_abmato'),('AUD-1797420887507-122','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-16 12:34:47','ten_abmato'),('AUD-1797425411395-588','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-16 13:50:11','ten_abmato'),('AUD-1797425435256-648','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-16 13:50:35','ten_abmato'),('AUD-1797425521092-998','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: TAB_ROOMS, TAB_INVENTORY, TAB_PURCHASE, TAB_FX, TAB_BOOKINGS, TAB_SERVICE, EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT, MANAGE_SERVICE_REQUESTS, MANAGE_FX_RATES, MANAGE_INVENTORY.','2026-12-16 13:52:01','ten_abmato'),('AUD-1797426419779-860','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-16 14:06:59','ten_abmato'),('AUD-1797426560476-165','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-16 14:09:20','ten_abmato'),('AUD-1797430583590-663','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-16 15:16:23','ten_abmato'),('AUD-1797430863349-522','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','RECEPTIONIST','Updated RECEPTIONIST permissions to: EDIT_UNIT_PRICE, EDIT_ROOM_PRICE, EDIT_DISCOUNT, MANAGE_SERVICE_REQUESTS, TAB_BOOKINGS, TAB_SERVICE, TAB_INVENTORY, TAB_ROOMS.','2026-12-16 15:21:03','ten_abmato'),('AUD-1797430943654-487','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','KITCHEN_BAR_STAFF','Updated KITCHEN_BAR_STAFF permissions to: TAB_SERVICE.','2026-12-16 15:22:23','ten_abmato'),('AUD-1797430963061-910','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','HOUSEKEEPING','Updated HOUSEKEEPING permissions to: TAB_SERVICE.','2026-12-16 15:22:43','ten_abmato'),('AUD-1797431031012-357','ife@abmatos.com','ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-1797068509157-761','ife@abmatos.com (ADMIN) logged into Abmato portal.','2026-12-16 15:23:51','ten_abmato'),('AUD-1797431258842-911','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-16 15:27:38','ten_abmato'),('AUD-1797432588676-630','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: TAB_PURCHASE, TAB_BOOKINGS, TAB_INVENTORY, TAB_ROOMS, EDIT_UNIT_PRICE, MANAGE_FX_RATES, MANAGE_SERVICE_REQUESTS, EDIT_ROOM_PRICE, TAB_FX, EDIT_DISCOUNT, TAB_SERVICE, MANAGE_INVENTORY.','2026-12-16 15:49:48','ten_abmato'),('AUD-1797432590715-483','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: TAB_PURCHASE, TAB_BOOKINGS, TAB_INVENTORY, TAB_ROOMS, EDIT_UNIT_PRICE, MANAGE_FX_RATES, MANAGE_SERVICE_REQUESTS, EDIT_ROOM_PRICE, TAB_FX, EDIT_DISCOUNT, TAB_SERVICE, MANAGE_INVENTORY.','2026-12-16 15:49:50','ten_abmato'),('AUD-1797432595193-719','superadmin@abmatos.com','SUPER_ADMIN','ROLE_PERMISSIONS_UPDATED','STAFF','ADMIN','Updated ADMIN permissions to: TAB_PURCHASE, TAB_BOOKINGS, TAB_INVENTORY, TAB_ROOMS, EDIT_UNIT_PRICE, MANAGE_FX_RATES, MANAGE_SERVICE_REQUESTS, EDIT_ROOM_PRICE, TAB_FX, EDIT_DISCOUNT, TAB_SERVICE, MANAGE_INVENTORY.','2026-12-16 15:49:55','ten_abmato'),('AUD-1797432605820-961','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-16 15:50:05','ten_abmato'),('AUD-1797432620365-829','ife@abmatos.com','ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-1797068509157-761','ife@abmatos.com (ADMIN) logged into Abmato portal.','2026-12-16 15:50:20','ten_abmato'),('AUD-1797434930676-532','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-16 16:28:50','ten_abmato'),('AUD-1797435169411-916','superadmin@abmatos.com','SUPER_ADMIN','PROPERTY_UNIT_UPDATED','PROPERTY','ABM-OGB-03','Updated Abmato Ogbomoso — Single Room 03 (Ogbomoso) nightly rate to ₦15,000.','2026-12-16 16:32:49','ten_abmato'),('AUD-1797435178682-947','superadmin@abmatos.com','SUPER_ADMIN','PROPERTY_UNIT_UPDATED','PROPERTY','ABM-OGB-07','Updated Abmato Ogbomoso — Single Room 07 (Ogbomoso) nightly rate to ₦15,000.','2026-12-16 16:32:58','ten_abmato'),('AUD-1797435183864-137','superadmin@abmatos.com','SUPER_ADMIN','PROPERTY_UNIT_UPDATED','PROPERTY','ABM-OGB-08','Updated Abmato Ogbomoso — Single Room 08 (Ogbomoso) nightly rate to ₦15,000.','2026-12-16 16:33:03','ten_abmato'),('AUD-1797435301795-540','superadmin@abmatos.com','SUPER_ADMIN','PROPERTY_UNIT_CREATED','PROPERTY','ABM-OGB-15','Added Abmato Ogbomoso - Hall (ABM-OGB-15) in Ogbomoso at ₦150,000/night.','2026-12-16 16:35:01','ten_abmato'),('AUD-1797435426024-742','superadmin@abmatos.com','SUPER_ADMIN','PROPERTY_UNIT_UPDATED','PROPERTY','ABM-OGB-15','Updated Abmato Ogbomoso - Event Hall (Ogbomoso) nightly rate to ₦150,000.','2026-12-16 16:37:06','ten_abmato'),('AUD-1797435499619-988','superadmin@abmatos.com','SUPER_ADMIN','PROPERTY_UNIT_UPDATED','PROPERTY','ABM-OGB-15','Updated Abmato Ogbomoso - Event Hall (Ogbomoso) nightly rate to ₦150,000.','2026-12-16 16:38:19','ten_abmato'),('AUD-1797443385145-843','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-SUPER-001','Abmato Super Admin (SUPER_ADMIN) logged into Abmato portal.','2026-12-16 18:49:45','ten_abmato'),('AUD-1797848469842-127','ife@abmatos.com','ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-1797068509157-761','ife@abmatos.com (ADMIN) logged into Abmato portal.','2026-12-21 11:21:09','ten_abmato'),('AUD-1798500743579-392','superadmin@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','superadmin@abmatos.com','[tenant:ten_abmato] Failed login attempt for superadmin@abmatos.com.','2026-12-29 00:32:23','ten_abmato'),('AUD-1798500747957-489','superadmin@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','superadmin@abmatos.com','[tenant:ten_abmato] Failed login attempt for superadmin@abmatos.com.','2026-12-29 00:32:27','ten_abmato'),('AUD-1798500762258-619','superadmin@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','superadmin@abmatos.com','[tenant:ten_abmato] Failed login attempt for superadmin@abmatos.com.','2026-12-29 00:32:42','ten_abmato'),('AUD-1798500800326-678','superadmin@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','superadmin@abmatos.com','[tenant:ten_abmato] Failed login attempt for superadmin@abmatos.com.','2026-12-29 00:33:20','ten_abmato'),('AUD-1798500807717-851','superadmin@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','superadmin@abmatos.com','[tenant:ten_abmato] Failed login attempt for superadmin@abmatos.com.','2026-12-29 00:33:27','ten_abmato'),('AUD-1798500829830-246','superadmin@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','superadmin@abmatos.com','[tenant:ten_abmato] Failed login attempt for superadmin@abmatos.com.','2026-12-29 00:33:49','ten_abmato'),('AUD-1798538228373-213','superadmin@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','superadmin@abmatos.com','[tenant:ten_abmato] Failed login attempt for superadmin@abmatos.com.','2026-12-29 10:57:08','ten_abmato'),('AUD-1798538246414-504','superadmin@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','superadmin@abmatos.com','[tenant:ten_abmato] Failed login attempt for superadmin@abmatos.com.','2026-12-29 10:57:26','ten_abmato'),('AUD-1798538248896-741','superadmin@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','superadmin@abmatos.com','[tenant:ten_abmato] Failed login attempt for superadmin@abmatos.com.','2026-12-29 10:57:28','ten_abmato'),('AUD-1798538256680-283','superadmin@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','superadmin@abmatos.com','[tenant:ten_abmato] Failed login attempt for superadmin@abmatos.com.','2026-12-29 10:57:36','ten_abmato'),('AUD-1798538278439-686','superadmin@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','superadmin@abmatos.com','[tenant:ten_abmato] Failed login attempt for superadmin@abmatos.com.','2026-12-29 10:57:58','ten_abmato'),('AUD-1798538280792-558','superadmin@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','superadmin@abmatos.com','[tenant:ten_abmato] Failed login attempt for superadmin@abmatos.com.','2026-12-29 10:58:00','ten_abmato'),('AUD-1798538290523-225','superadmin@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','superadmin@abmatos.com','[tenant:ten_abmato] Failed login attempt for superadmin@abmatos.com.','2026-12-29 10:58:10','ten_abmato'),('AUD-1798538291537-294','superadmin@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','superadmin@abmatos.com','[tenant:ten_abmato] Failed login attempt for superadmin@abmatos.com.','2026-12-29 10:58:11','ten_abmato'),('AUD-1798538292449-533','superadmin@abmatos.com','SYSTEM','STAFF_LOGIN_FAILED','AUTH','superadmin@abmatos.com','[tenant:ten_abmato] Failed login attempt for superadmin@abmatos.com.','2026-12-29 10:58:12','ten_abmato'),('AUD-1798539439204-594','superadmin@abmatos.com','SUPER_ADMIN','STAFF_USER_UPDATED','STAFF','STF-1797068509157-761','[tenant:ten_abmato] Updated staff account ife@abmatos.com (MANAGER • Ogbomoso).','2026-12-29 11:17:19','ten_abmato'),('AUD-1798539623582-967','superadmin@abmatos.com','SUPER_ADMIN','STAFF_USER_CREATED','STAFF','STF-1798539623501-700','[tenant:ten_abmato] Created SUPER_ADMIN account for Super Administratives (superadmin@abmatos.com) assigned to ALL.','2026-12-29 11:20:23','ten_abmato'),('AUD-1798539770172-502','superadmin@abmatos.com','SUPER_ADMIN','STAFF_USER_CREATED','STAFF','STF-1798539770104-805','[tenant:ten_abmato] Created MANAGER account for Ope Abuja Manager (opeabujamanager@abmatos.com) assigned to Abuja.','2026-12-29 11:22:50','ten_abmato'),('AUD-1798539875876-352','superadmin@abmatos.com','SUPER_ADMIN','STAFF_USER_CREATED','STAFF','STF-1798539875808-308','[tenant:ten_abmato] Created RECEPTIONIST account for Abuja Receptionist (abujareceptionist@abmatos.com) assigned to Abuja.','2026-12-29 11:24:35','ten_abmato'),('AUD-1798539919470-393','superadmin@abmatos.com','SUPER_ADMIN','STAFF_USER_CREATED','STAFF','STF-1798539919406-210','[tenant:ten_abmato] Created RECEPTIONIST account for Lagos Receptionist (lagosreceptionist@abmatos.com) assigned to Lagos.','2026-12-29 11:25:19','ten_abmato'),('AUD-1798539963045-361','superadmin@abmatos.com','SUPER_ADMIN','STAFF_USER_CREATED','STAFF','STF-1798539962974-995','[tenant:ten_abmato] Created RECEPTIONIST account for Ogbomoso Receptionist (ogbomosoreceptionist@abmatos.com) assigned to Ogbomoso.','2026-12-29 11:26:03','ten_abmato'),('AUD-1798540050769-651','superadmin@abmatos.com','SUPER_ADMIN','STAFF_LOGIN_SUCCESS','AUTH','STF-1798539623501-700','[tenant:ten_abmato] Super Administratives (SUPER_ADMIN) signed in [PLATFORM_OWNER].','2026-12-29 11:27:30','ten_abmato'),('AUD-1798540241903-665','superadmin@abmatos.com','SUPER_ADMIN','STAFF_PASSWORD_UPDATED','STAFF','STF-1797068509157-761','[tenant:ten_abmato] Updated password for staff account ife@abmatos.com.','2026-12-29 11:30:41','ten_abmato'),('AUD-1798540267888-278','ife@abmatos.com','MANAGER','STAFF_LOGIN_SUCCESS','AUTH','STF-1797068509157-761','[tenant:ten_abmato] Ife Ogbomoso Manager (MANAGER) signed in.','2026-12-29 11:31:07','ten_abmato'),('AUD-1798540280977-172','ife@abmatos.com','MANAGER','STAFF_LOGIN_SUCCESS','AUTH','STF-1797068509157-761','[tenant:ten_abmato] Ife Ogbomoso Manager (MANAGER) signed in.','2026-12-29 11:31:20','ten_abmato');
/*!40000 ALTER TABLE `audit_logs` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `booking_price_snapshots`
--

DROP TABLE IF EXISTS `booking_price_snapshots`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `booking_price_snapshots` (
  `booking_id` bigint NOT NULL,
  `base_currency` char(3) NOT NULL DEFAULT 'NGN',
  `display_currency` char(3) NOT NULL DEFAULT 'NGN',
  `fx_rate_used` decimal(14,6) NOT NULL DEFAULT '1.000000',
  `nights` int unsigned NOT NULL,
  `room_subtotal_minor` bigint NOT NULL,
  `addons_subtotal_minor` bigint NOT NULL DEFAULT '0',
  `discount_minor` bigint NOT NULL DEFAULT '0',
  `tax_minor` bigint NOT NULL DEFAULT '0',
  `service_charge_minor` bigint NOT NULL DEFAULT '0',
  `grand_total_minor` bigint NOT NULL,
  `breakdown_json` json NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`booking_id`),
  CONSTRAINT `fk_snapshot_booking` FOREIGN KEY (`booking_id`) REFERENCES `bookings` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `booking_price_snapshots`
--

LOCK TABLES `booking_price_snapshots` WRITE;
/*!40000 ALTER TABLE `booking_price_snapshots` DISABLE KEYS */;
/*!40000 ALTER TABLE `booking_price_snapshots` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `bookings`
--

DROP TABLE IF EXISTS `bookings`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `bookings` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `booking_reference` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `unit_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `guest_full_name` varchar(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `guest_email` varchar(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `guest_phone` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `guest_country` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'Nigeria',
  `special_requests` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `check_in` date NOT NULL,
  `check_out` date NOT NULL,
  `nights` int NOT NULL,
  `guests` int NOT NULL,
  `nightly_subtotal_ngn` bigint NOT NULL,
  `cleaning_fee_ngn` bigint NOT NULL,
  `service_fee_ngn` bigint NOT NULL,
  `tax_ngn` bigint NOT NULL,
  `total_amount_ngn` bigint NOT NULL,
  `display_currency` varchar(8) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'NGN',
  `status` enum('PENDING_PAYMENT','CONFIRMED','CANCELLED','COMPLETED') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'PENDING_PAYMENT',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ten_abmato',
  PRIMARY KEY (`id`),
  UNIQUE KEY `booking_reference` (`booking_reference`),
  KEY `idx_bookings_unit_dates` (`unit_id`,`check_in`,`check_out`),
  KEY `idx_bookings_status` (`status`),
  KEY `idx_bookings_tenant_id` (`tenant_id`),
  CONSTRAINT `fk_bookings_unit` FOREIGN KEY (`unit_id`) REFERENCES `property_units` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=12 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `bookings`
--

LOCK TABLES `bookings` WRITE;
/*!40000 ALTER TABLE `bookings` DISABLE KEYS */;
INSERT INTO `bookings` VALUES (1,'ABM-2026-272893','abmato-rm-101','Oduleye','ctistechnologies@gmail.com','8059318564','Nigeria',NULL,'2026-12-14','2026-12-17',3,2,435000,20000,43500,37388,535888,'NGN','CONFIRMED','2026-12-11 19:14:42','2026-12-11 19:14:42','ten_abmato'),(11,'ABM-2026-507244','abmato-apt-204','Oluwatosin Oduleye','oduleyefolorunsho@yahoo.com','','Nigeria',NULL,'2026-12-29','2026-12-30',1,1,150000,0,0,0,150000,'NGN','CONFIRMED','2026-12-29 09:56:23','2026-12-29 09:56:23','ten_abmato');
/*!40000 ALTER TABLE `bookings` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `currency_rates`
--

DROP TABLE IF EXISTS `currency_rates`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `currency_rates` (
  `currency_code` enum('NGN','USD','EUR','GBP') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `rate_from_ngn` decimal(18,10) NOT NULL,
  `ngn_per_unit` decimal(14,2) NOT NULL,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ten_abmato',
  PRIMARY KEY (`currency_code`),
  KEY `idx_currency_rates_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `currency_rates`
--

LOCK TABLES `currency_rates` WRITE;
/*!40000 ALTER TABLE `currency_rates` DISABLE KEYS */;
INSERT INTO `currency_rates` VALUES ('NGN',1.0000000000,1.00,'2026-12-12 00:53:29','ten_abmato'),('USD',0.0006250000,1600.00,'2026-12-12 00:53:29','ten_abmato'),('EUR',0.0005780347,1730.00,'2026-12-12 00:53:29','ten_abmato'),('GBP',0.0004926108,2030.00,'2026-12-12 00:53:29','ten_abmato');
/*!40000 ALTER TABLE `currency_rates` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `folio_entries`
--

DROP TABLE IF EXISTS `folio_entries`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `folio_entries` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `booking_id` bigint NOT NULL,
  `entry_type` enum('ROOM_CHARGE','ADDON_CHARGE','TAX','DISCOUNT','PAYMENT','REFUND','WRITE_OFF') NOT NULL,
  `description` varchar(255) NOT NULL,
  `amount_minor` bigint NOT NULL,
  `currency` char(3) NOT NULL DEFAULT 'NGN',
  `provider` varchar(64) DEFAULT NULL,
  `provider_ref` varchar(128) DEFAULT NULL,
  `created_by` varchar(191) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_folio_booking` (`booking_id`),
  CONSTRAINT `fk_folio_booking` FOREIGN KEY (`booking_id`) REFERENCES `bookings` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `folio_entries`
--

LOCK TABLES `folio_entries` WRITE;
/*!40000 ALTER TABLE `folio_entries` DISABLE KEYS */;
INSERT INTO `folio_entries` VALUES (1,11,'PAYMENT','Flutterwave settlement (FLW-150000-NGN-STAY-607c8e3e-d410-4012-9c6e-1d7ea19cf4b7)',-15000000,'NGN','Flutterwave','10698168','VERIFY_CALLBACK','2026-12-29 09:56:23');
/*!40000 ALTER TABLE `folio_entries` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `guest_bill_charges`
--

DROP TABLE IF EXISTS `guest_bill_charges`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `guest_bill_charges` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `booking_reference` varchar(64) NOT NULL,
  `request_id` varchar(64) NOT NULL,
  `department` varchar(32) NOT NULL,
  `items_summary` text NOT NULL,
  `amount_ngn` int NOT NULL DEFAULT '0',
  `payment_mode` varchar(24) NOT NULL DEFAULT 'BILL_TO_ROOM',
  `payment_reference` varchar(120) DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_charge_request` (`request_id`),
  KEY `idx_charge_booking_ref` (`booking_reference`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `guest_bill_charges`
--

LOCK TABLES `guest_bill_charges` WRITE;
/*!40000 ALTER TABLE `guest_bill_charges` DISABLE KEYS */;
/*!40000 ALTER TABLE `guest_bill_charges` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `guest_profiles`
--

DROP TABLE IF EXISTS `guest_profiles`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `guest_profiles` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `full_name` varchar(160) NOT NULL,
  `email` varchar(191) DEFAULT NULL,
  `phone` varchar(40) DEFAULT NULL,
  `nationality` varchar(64) DEFAULT NULL,
  `vip_tier` enum('STANDARD','REPEAT','VIP') NOT NULL DEFAULT 'STANDARD',
  `notes` text,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_guest_email` (`email`),
  KEY `idx_guest_phone` (`phone`)
) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `guest_profiles`
--

LOCK TABLES `guest_profiles` WRITE;
/*!40000 ALTER TABLE `guest_profiles` DISABLE KEYS */;
/*!40000 ALTER TABLE `guest_profiles` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `idempotency_keys`
--

DROP TABLE IF EXISTS `idempotency_keys`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `idempotency_keys` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `idempotency_key` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `scope` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `request_hash` char(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `response_status` int NOT NULL,
  `response_json` json NOT NULL,
  `expires_at` datetime NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_idempotency_key` (`idempotency_key`),
  KEY `idx_idempotency_expires` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `idempotency_keys`
--

LOCK TABLES `idempotency_keys` WRITE;
/*!40000 ALTER TABLE `idempotency_keys` DISABLE KEYS */;
/*!40000 ALTER TABLE `idempotency_keys` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `internal_messages`
--

DROP TABLE IF EXISTS `internal_messages`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `internal_messages` (
  `id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `sender_email` varchar(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `sender_name` varchar(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `sender_role` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `recipient_email` varchar(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ALL_STAFF',
  `location` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ALL',
  `subject` varchar(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'General',
  `body` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `IX_internal_messages_recipient` (`recipient_email`,`created_at`),
  KEY `IX_internal_messages_location` (`location`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `internal_messages`
--

LOCK TABLES `internal_messages` WRITE;
/*!40000 ALTER TABLE `internal_messages` DISABLE KEYS */;
INSERT INTO `internal_messages` VALUES ('MSG-2','superadmin@abmatos.com','Abmato Super Admin','SUPER_ADMIN','ife@abmatos.com','Abuja','Chat from Abmato Super Admin','hi ife','2026-12-15 16:41:07'),('MSG-3','ife@abmatos.com','ife@abmatos.com','ADMIN','ALL_STAFF','ALL','Chat from ife@abmatos.com','fine from here','2026-12-15 16:41:35');
/*!40000 ALTER TABLE `internal_messages` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `inventory_calendar`
--

DROP TABLE IF EXISTS `inventory_calendar`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `inventory_calendar` (
  `unit_id` varchar(64) NOT NULL,
  `stay_date` date NOT NULL,
  `property_id` varchar(64) NOT NULL,
  `state` enum('AVAILABLE','HELD','BOOKED','BLOCKED_MAINTENANCE') NOT NULL DEFAULT 'AVAILABLE',
  `booking_id` bigint DEFAULT NULL,
  `hold_token` varchar(64) DEFAULT NULL,
  `expires_at` datetime DEFAULT NULL,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`unit_id`,`stay_date`),
  KEY `idx_calendar_booking` (`booking_id`),
  KEY `idx_calendar_expiry` (`state`,`expires_at`),
  CONSTRAINT `fk_calendar_booking` FOREIGN KEY (`booking_id`) REFERENCES `bookings` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `inventory_calendar`
--

LOCK TABLES `inventory_calendar` WRITE;
/*!40000 ALTER TABLE `inventory_calendar` DISABLE KEYS */;
/*!40000 ALTER TABLE `inventory_calendar` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `inventory_items`
--

DROP TABLE IF EXISTS `inventory_items`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `inventory_items` (
  `id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `sku` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `department` enum('Kitchen','Bar','Housekeeping','Maintenance') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `location` enum('Abuja','Lagos','Ogbomoso') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `quantity` int NOT NULL DEFAULT '0',
  `reorder_level` int NOT NULL DEFAULT '5',
  `unit_label` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'units',
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ten_abmato',
  PRIMARY KEY (`id`),
  UNIQUE KEY `UX_inventory_sku_location` (`sku`,`location`),
  KEY `idx_inventory_items_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `inventory_items`
--

LOCK TABLES `inventory_items` WRITE;
/*!40000 ALTER TABLE `inventory_items` DISABLE KEYS */;
INSERT INTO `inventory_items` VALUES ('INV-1797255285790-394','ABJ','Tishel Paper','Kitchen','Abuja',0,5,'units','2026-12-14 14:34:57','ten_abmato');
/*!40000 ALTER TABLE `inventory_items` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `menu_chart_items`
--

DROP TABLE IF EXISTS `menu_chart_items`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `menu_chart_items` (
  `id` varchar(64) NOT NULL,
  `department` varchar(32) NOT NULL,
  `name` varchar(160) NOT NULL,
  `price_ngn` int NOT NULL DEFAULT '0',
  `description` text,
  `is_available` tinyint(1) NOT NULL DEFAULT '1',
  `location` varchar(32) NOT NULL DEFAULT 'ALL',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_menu_dept_avail` (`department`,`is_available`),
  KEY `idx_menu_location` (`location`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `menu_chart_items`
--

LOCK TABLES `menu_chart_items` WRITE;
/*!40000 ALTER TABLE `menu_chart_items` DISABLE KEYS */;
INSERT INTO `menu_chart_items` VALUES ('srv-bar-01','Bar','Chilled Beverages & Soft Drinks Pack',5000,'Assorted chilled drinks, sparkling water, and mixers.',1,'ALL','2026-12-18 07:53:22','2026-12-18 07:53:22'),('srv-bar-02','Bar','Lounge Mocktails & Cocktails',9500,'Signature house drinks prepared fresh by the lounge bar.',1,'ALL','2026-12-18 07:53:22','2026-12-18 07:53:22'),('srv-kit-01','Kitchen','Jollof Rice & Grilled Chicken',12000,'Smoky party-style rice served with grilled chicken and sides.',1,'ALL','2026-12-18 07:53:22','2026-12-18 07:53:22'),('srv-kit-02','Kitchen','Pepper Soup & Protein Platter',11000,'Hot spiced broth prepared fresh in the Abmato kitchen.',1,'ALL','2026-12-18 07:53:22','2026-12-18 07:53:22'),('srv-rm-01','Room Service','Morning Breakfast Tray & Coffee',8500,'Fresh pastries, eggs, toast, and hot coffee or tea delivered to room.',1,'ALL','2026-12-18 07:53:22','2026-12-18 07:53:22'),('srv-rm-02','Room Service','Express Laundry & Pressing',6000,'Same-day garment care and neat pressing for checked-in guests.',1,'ALL','2026-12-18 07:53:22','2026-12-18 07:53:22');
/*!40000 ALTER TABLE `menu_chart_items` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `outbox_events`
--

DROP TABLE IF EXISTS `outbox_events`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `outbox_events` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `event_type` varchar(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `aggregate_type` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `aggregate_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `payload_json` json NOT NULL,
  `status` enum('PENDING','PROCESSING','SENT','FAILED') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'PENDING',
  `attempts` int unsigned NOT NULL DEFAULT '0',
  `last_error` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `next_attempt_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_outbox_poll` (`status`,`next_attempt_at`,`id`),
  KEY `idx_outbox_aggregate` (`aggregate_type`,`aggregate_id`)
) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `outbox_events`
--

LOCK TABLES `outbox_events` WRITE;
/*!40000 ALTER TABLE `outbox_events` DISABLE KEYS */;
INSERT INTO `outbox_events` VALUES (1,'PAYMENT_SETTLED','BOOKING','11','{\"source\": \"VERIFY_CALLBACK\", \"currency\": \"NGN\", \"amountNGN\": 150000, \"transactionId\": \"10698168\", \"bookingReference\": \"ABM-2026-507244\", \"paymentReference\": \"FLW-150000-NGN-STAY-607c8e3e-d410-4012-9c6e-1d7ea19cf4b7\"}','PENDING',0,NULL,'2026-12-29 10:56:24','2026-12-29 10:56:24','2026-12-29 10:56:24');
/*!40000 ALTER TABLE `outbox_events` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `payment_transactions`
--

DROP TABLE IF EXISTS `payment_transactions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `payment_transactions` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `booking_id` bigint NOT NULL,
  `payment_reference` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `gateway` enum('Paystack','Flutterwave','Stripe') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `currency` varchar(8) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'NGN',
  `amount_ngn` bigint NOT NULL,
  `charged_amount` decimal(14,2) NOT NULL,
  `gateway_status` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'SUCCESS',
  `raw_payload` json DEFAULT NULL,
  `paid_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ten_abmato',
  PRIMARY KEY (`id`),
  UNIQUE KEY `payment_reference` (`payment_reference`),
  KEY `fk_payments_booking` (`booking_id`),
  KEY `idx_payment_transactions_tenant_id` (`tenant_id`),
  CONSTRAINT `fk_payments_booking` FOREIGN KEY (`booking_id`) REFERENCES `bookings` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `payment_transactions`
--

LOCK TABLES `payment_transactions` WRITE;
/*!40000 ALTER TABLE `payment_transactions` DISABLE KEYS */;
INSERT INTO `payment_transactions` VALUES (1,1,'PAYSTACK-TX-272893','Paystack','NGN',535888,535888.00,'SUCCESS',NULL,'2026-12-11 19:14:42','ten_abmato'),(2,11,'FLW-150000-NGN-STAY-607c8e3e-d410-4012-9c6e-1d7ea19cf4b7','Flutterwave','NGN',150000,150000.00,'SUCCESS',NULL,'2026-12-29 09:56:23','ten_abmato');
/*!40000 ALTER TABLE `payment_transactions` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `properties`
--

DROP TABLE IF EXISTS `properties`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `properties` (
  `id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `brand_slug` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'abmatovacationhome',
  `name` varchar(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `city` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `country` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `address_line` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `properties`
--

LOCK TABLES `properties` WRITE;
/*!40000 ALTER TABLE `properties` DISABLE KEYS */;
INSERT INTO `properties` VALUES ('abmato-abuja-maitama','abmatovacationhome','Abmato Diplomatic Villas Abuja','Abuja (Maitama)','Nigeria',NULL,1,'2026-12-11 19:02:55'),('abmato-lagos-eko','abmatovacationhome','Abmato Oceanfront Eko Atlantic','Lagos (Eko Atlantic)','Nigeria',NULL,1,'2026-12-11 19:02:55'),('abmato-lagos-lekki','abmatovacationhome','Abmato Skyview Lekki Residences','Lagos (Lekki Phase 1)','Nigeria',NULL,1,'2026-12-11 19:02:55'),('abmato-lagos-vi','abmatovacationhome','Abmato Victoria Island Suites','Lagos (Victoria Island)','Nigeria',NULL,1,'2026-12-11 19:02:55');
/*!40000 ALTER TABLE `properties` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `property_locations`
--

DROP TABLE IF EXISTS `property_locations`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `property_locations` (
  `id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` enum('Abuja','Lagos','Ogbomoso') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `display_name` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `city_label` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `country` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'Nigeria',
  `contact_phones` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `contact_email` varchar(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `website` varchar(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'www.abmatos.com',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `property_locations`
--

LOCK TABLES `property_locations` WRITE;
/*!40000 ALTER TABLE `property_locations` DISABLE KEYS */;
INSERT INTO `property_locations` VALUES ('abmato-loc-abuja','Abuja','Abuja','Abuja, FCT','Nigeria','09160914077, 09048659724','info@abmatosabuja.com','www.abmatos.com','2026-12-12 00:53:29'),('abmato-loc-lagos','Lagos','Lagos','Lagos State','Nigeria',NULL,'info@abmatoslagos.com','www.abmatos.com','2026-12-12 00:53:29'),('abmato-loc-ogbomoso','Ogbomoso','Ogbomosho','Ogbomosho, Oyo State','Nigeria',NULL,'info@abmatosogbomoso.com','www.abmatos.com','2026-12-12 00:53:29');
/*!40000 ALTER TABLE `property_locations` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `property_units`
--

DROP TABLE IF EXISTS `property_units`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `property_units` (
  `id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `property_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `unit_code` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `category` enum('Hotel Suite','Vacation Villa','Penthouse Apartment','Beachfront Residence') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `max_guests` int NOT NULL,
  `bedrooms` int NOT NULL,
  `bathrooms` int NOT NULL,
  `size_sqm` int NOT NULL,
  `bed_type` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `nightly_rate_ngn` bigint NOT NULL,
  `cleaning_fee_ngn` bigint NOT NULL DEFAULT '0',
  `service_fee_rate` decimal(5,4) NOT NULL DEFAULT '0.1000',
  `rating` decimal(3,2) NOT NULL DEFAULT '5.00',
  `review_count` int NOT NULL DEFAULT '0',
  `is_instant_book` tinyint(1) NOT NULL DEFAULT '1',
  `hero_image` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `description` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ten_abmato',
  PRIMARY KEY (`id`),
  UNIQUE KEY `unit_code` (`unit_code`),
  KEY `fk_units_property` (`property_id`),
  KEY `idx_property_units_tenant_id` (`tenant_id`),
  CONSTRAINT `fk_units_property` FOREIGN KEY (`property_id`) REFERENCES `properties` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `property_units`
--

LOCK TABLES `property_units` WRITE;
/*!40000 ALTER TABLE `property_units` DISABLE KEYS */;
INSERT INTO `property_units` VALUES ('abmato-apt-204','abmato-lagos-lekki','ABM-APT-204','Abmato Skyview 2-Bedroom Apartment','Penthouse Apartment',4,2,2,115,'2 King Beds',265000,35000,0.1000,4.95,94,1,'/img/room/room-2.jpg','Spacious two-bedroom vacation apartment ideal for families, executives, and extended stays with full dining, lounge, and balcony terrace.','2026-12-11 19:02:57','ten_abmato'),('abmato-bch-402','abmato-lagos-eko','ABM-BCH-402','Atlantic Breeze Oceanfront Apartment','Beachfront Residence',4,2,2,130,'1 King, 2 Queen Beds',340000,40000,0.1000,4.88,81,1,'/img/room/room-4.jpg','Sunlit coastal apartment combining resort-style amenities with homelike comfort for short breaks and international visitors.','2026-12-11 19:02:57','ten_abmato'),('abmato-rm-101','abmato-lagos-vi','ABM-RM-101','Victoria Executive Suite','Hotel Suite',2,1,1,48,'King Bed',145000,20000,0.1000,4.90,128,1,'/img/room/room-1.jpg','Designed for business and leisure travelers at Abmato Vacation Home, pairing classic hospitality comfort with quiet acoustic insulation and a dedicated executive workspace.','2026-12-11 19:02:57','ten_abmato'),('abmato-vil-301','abmato-abuja-maitama','ABM-VIL-301','Diplomatic Garden Residence Villa','Vacation Villa',6,3,3,210,'3 King Beds',420000,50000,0.1000,4.92,67,1,'/img/room/room-3.jpg','Private multi-bedroom vacation residence crafted for group retreats, diplomatic visits, and family getaways under Abmato Vacation Home.','2026-12-11 19:02:57','ten_abmato');
/*!40000 ALTER TABLE `property_units` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `purchase_invoices`
--

DROP TABLE IF EXISTS `purchase_invoices`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `purchase_invoices` (
  `id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `invoice_number` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `po_number` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `supplier_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `supplier_name` varchar(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `location` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `items_json` json NOT NULL,
  `amount_ngn` bigint NOT NULL DEFAULT '0',
  `due_date` date NOT NULL,
  `status` enum('UNPAID','PARTIAL','PAID') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'UNPAID',
  `stock_added_at_save` tinyint(1) NOT NULL DEFAULT '1',
  `billed_and_deducted` tinyint(1) NOT NULL DEFAULT '0',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ten_abmato',
  PRIMARY KEY (`id`),
  UNIQUE KEY `invoice_number` (`invoice_number`),
  KEY `fk_pinv_supplier` (`supplier_id`),
  KEY `idx_purchase_invoices_tenant` (`tenant_id`),
  CONSTRAINT `fk_pinv_supplier` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `purchase_invoices`
--

LOCK TABLES `purchase_invoices` WRITE;
/*!40000 ALTER TABLE `purchase_invoices` DISABLE KEYS */;
/*!40000 ALTER TABLE `purchase_invoices` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `purchase_orders`
--

DROP TABLE IF EXISTS `purchase_orders`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `purchase_orders` (
  `id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `po_number` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `supplier_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `supplier_name` varchar(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `location` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `items_summary` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `total_amount_ngn` bigint NOT NULL DEFAULT '0',
  `status` enum('DRAFT','ORDERED','RECEIVED') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ORDERED',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ten_abmato',
  PRIMARY KEY (`id`),
  UNIQUE KEY `po_number` (`po_number`),
  KEY `fk_po_supplier` (`supplier_id`),
  KEY `idx_purchase_orders_tenant` (`tenant_id`),
  CONSTRAINT `fk_po_supplier` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `purchase_orders`
--

LOCK TABLES `purchase_orders` WRITE;
/*!40000 ALTER TABLE `purchase_orders` DISABLE KEYS */;
/*!40000 ALTER TABLE `purchase_orders` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `purchase_returns`
--

DROP TABLE IF EXISTS `purchase_returns`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `purchase_returns` (
  `id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `return_number` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `po_number` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `supplier_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `supplier_name` varchar(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `location` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `items_summary` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `refund_amount_ngn` bigint NOT NULL DEFAULT '0',
  `reason` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ten_abmato',
  PRIMARY KEY (`id`),
  UNIQUE KEY `return_number` (`return_number`),
  KEY `fk_pret_supplier` (`supplier_id`),
  KEY `idx_purchase_returns_tenant` (`tenant_id`),
  CONSTRAINT `fk_pret_supplier` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `purchase_returns`
--

LOCK TABLES `purchase_returns` WRITE;
/*!40000 ALTER TABLE `purchase_returns` DISABLE KEYS */;
/*!40000 ALTER TABLE `purchase_returns` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `rate_plans`
--

DROP TABLE IF EXISTS `rate_plans`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `rate_plans` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `property_id` varchar(64) NOT NULL,
  `code` varchar(40) NOT NULL,
  `name` varchar(120) NOT NULL,
  `pricing_model` enum('PER_NIGHT','PER_PERSON') NOT NULL DEFAULT 'PER_NIGHT',
  `refundable` tinyint(1) NOT NULL DEFAULT '1',
  `tax_rate_bps` int unsigned NOT NULL DEFAULT '750',
  `service_charge_bps` int unsigned NOT NULL DEFAULT '1000',
  `active` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_rate_plan` (`property_id`,`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `rate_plans`
--

LOCK TABLES `rate_plans` WRITE;
/*!40000 ALTER TABLE `rate_plans` DISABLE KEYS */;
/*!40000 ALTER TABLE `rate_plans` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `role_permissions`
--

DROP TABLE IF EXISTS `role_permissions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `role_permissions` (
  `role_name` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `permission_key` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ten_abmato',
  PRIMARY KEY (`role_name`,`permission_key`),
  KEY `idx_role_permissions_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `role_permissions`
--

LOCK TABLES `role_permissions` WRITE;
/*!40000 ALTER TABLE `role_permissions` DISABLE KEYS */;
/*!40000 ALTER TABLE `role_permissions` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `service_requests`
--

DROP TABLE IF EXISTS `service_requests`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `service_requests` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `request_id` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `location` enum('Abuja','Lagos','Ogbomoso') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `room_or_apartment` varchar(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `booking_reference` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `guest_name` varchar(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `department` enum('Room Service','Bar','Kitchen') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `items_summary` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `estimated_total_ngn` bigint NOT NULL DEFAULT '0',
  `payment_mode` varchar(24) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'BILL_TO_ROOM',
  `billed_to_guest_bill` tinyint(1) NOT NULL DEFAULT '1',
  `payment_reference` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `notes` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `status` enum('RECEIVED','PREPARING','DELIVERED') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'RECEIVED',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ten_abmato',
  PRIMARY KEY (`id`),
  UNIQUE KEY `request_id` (`request_id`),
  KEY `IX_service_requests_location_dept` (`location`,`department`),
  KEY `idx_srv_booking_ref` (`booking_reference`),
  KEY `idx_srv_location_dept` (`location`,`department`),
  KEY `idx_service_requests_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `service_requests`
--

LOCK TABLES `service_requests` WRITE;
/*!40000 ALTER TABLE `service_requests` DISABLE KEYS */;
/*!40000 ALTER TABLE `service_requests` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `staff_users`
--

DROP TABLE IF EXISTS `staff_users`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `staff_users` (
  `id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `full_name` varchar(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `email` varchar(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `password_hash` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `role` enum('SUPER_ADMIN','ADMIN','MANAGER','RECEPTIONIST','KITCHEN_BAR_STAFF','HOUSEKEEPING') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `location` enum('ALL','Abuja','Lagos','Ogbomoso') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ALL',
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ten_abmato',
  PRIMARY KEY (`id`),
  UNIQUE KEY `email` (`email`),
  KEY `idx_staff_users_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `staff_users`
--

LOCK TABLES `staff_users` WRITE;
/*!40000 ALTER TABLE `staff_users` DISABLE KEYS */;
INSERT INTO `staff_users` VALUES ('STF-1797068509157-761','Ife Ogbomoso Manager','ife@abmatos.com','scrypt:8cd7aae12a20b334c98ad54b0deb4065:56b15b3c24bc7d0431add2c8b354b64b61d536f8dbf058f433bfaff616833a0099fa206486ff7f035b51e756d3a9e50c0050b74829fc0574e8f057c07a211b0e','MANAGER','Ogbomoso',1,'2026-12-14 19:11:29','ten_abmato'),('STF-1798539623501-700','Super Administratives','superadmin@abmatos.com','scrypt:58f77a6279946438f53cb1e381fbde3c:c6725bfbdc7879f5810ba0a30b98399fdae4aa9005dc6d63d9e83218014fc40e89589e355fd292105671da50ca5b40d71383d4d504497c574be18ad19b848b68','SUPER_ADMIN','ALL',1,'2026-12-29 11:20:23','ten_abmato'),('STF-1798539770104-805','Ope Abuja Manager','opeabujamanager@abmatos.com','scrypt:f56b12c441b4ee2d319e4637644cebee:30bb5bf68cc018f0665b45e1ec07bc9173374b61faa0c35e6d3a52875aca03e97b5f6c4bccec6dcee4fa52c7dfe38209a3a861d3b64b0b5be41cc486ebc7985e','MANAGER','Abuja',1,'2026-12-29 11:22:50','ten_abmato'),('STF-1798539875808-308','Abuja Receptionist','abujareceptionist@abmatos.com','scrypt:ec104997dff20ed180e7748ffc1d5300:c7f2778b172282737c7759ea5b571956bd658cae94e949349495f235ba278b7eca40cfc38af47fb9c11606b852adac9203215bd42e9e1dc2732b7bff8f9e4684','RECEPTIONIST','Abuja',1,'2026-12-29 11:24:35','ten_abmato'),('STF-1798539919406-210','Lagos Receptionist','lagosreceptionist@abmatos.com','scrypt:8de79b59a76dc15601cd58858f23a164:68112b1eef5b7c874d82e2f5265910df409ac3a3ecf6d1cf5f02eaf0addea88bd2b195709a3921a56d4821c54d9b48429e3ee75d0228fcce88a45482e3b6c710','RECEPTIONIST','Lagos',1,'2026-12-29 11:25:19','ten_abmato'),('STF-1798539962974-995','Ogbomoso Receptionist','ogbomosoreceptionist@abmatos.com','scrypt:47e3f2232cf18c85c5d44b3b410914be:81d94e828b823e70391f5ce8af5a36cd9651afc936d8b3d5c5cef7f7b0f9050bb8c4c8dcb0807ad115f245803e257c0aece11c0673ad4b9317bab3df5def834a','RECEPTIONIST','Ogbomoso',1,'2026-12-29 11:26:03','ten_abmato');
/*!40000 ALTER TABLE `staff_users` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `supplier_credit_notes`
--

DROP TABLE IF EXISTS `supplier_credit_notes`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `supplier_credit_notes` (
  `id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `credit_note_number` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `return_number` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `supplier_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `supplier_name` varchar(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `amount_ngn` bigint NOT NULL DEFAULT '0',
  `status` enum('OPEN','APPLIED') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'OPEN',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ten_abmato',
  PRIMARY KEY (`id`),
  UNIQUE KEY `credit_note_number` (`credit_note_number`),
  KEY `fk_scn_supplier` (`supplier_id`),
  KEY `idx_supplier_credit_notes_tenant` (`tenant_id`),
  CONSTRAINT `fk_scn_supplier` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `supplier_credit_notes`
--

LOCK TABLES `supplier_credit_notes` WRITE;
/*!40000 ALTER TABLE `supplier_credit_notes` DISABLE KEYS */;
/*!40000 ALTER TABLE `supplier_credit_notes` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `supplier_payments`
--

DROP TABLE IF EXISTS `supplier_payments`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `supplier_payments` (
  `id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `payment_ref` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `invoice_number` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `supplier_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `supplier_name` varchar(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `method` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'Bank Transfer',
  `amount_ngn` bigint NOT NULL DEFAULT '0',
  `paid_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ten_abmato',
  PRIMARY KEY (`id`),
  UNIQUE KEY `payment_ref` (`payment_ref`),
  KEY `fk_spay_supplier` (`supplier_id`),
  KEY `idx_supplier_payments_tenant` (`tenant_id`),
  CONSTRAINT `fk_spay_supplier` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `supplier_payments`
--

LOCK TABLES `supplier_payments` WRITE;
/*!40000 ALTER TABLE `supplier_payments` DISABLE KEYS */;
/*!40000 ALTER TABLE `supplier_payments` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `suppliers`
--

DROP TABLE IF EXISTS `suppliers`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `suppliers` (
  `id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `code` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `contact_person` varchar(140) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `email` varchar(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `phone` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `location` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ALL',
  `category` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `payment_terms` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'Net 14',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ten_abmato',
  PRIMARY KEY (`id`),
  UNIQUE KEY `code` (`code`),
  KEY `idx_suppliers_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `suppliers`
--

LOCK TABLES `suppliers` WRITE;
/*!40000 ALTER TABLE `suppliers` DISABLE KEYS */;
/*!40000 ALTER TABLE `suppliers` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `tenant_branches`
--

DROP TABLE IF EXISTS `tenant_branches`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `tenant_branches` (
  `id` varchar(64) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `code` varchar(16) NOT NULL,
  `name` varchar(100) NOT NULL,
  `city_label` varchar(120) NOT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `sort_order` int NOT NULL DEFAULT '0',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tenant_branch_code` (`tenant_id`,`code`),
  UNIQUE KEY `uq_tenant_branch_name` (`tenant_id`,`name`),
  KEY `idx_tenant_branches_tenant` (`tenant_id`,`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `tenant_branches`
--

LOCK TABLES `tenant_branches` WRITE;
/*!40000 ALTER TABLE `tenant_branches` DISABLE KEYS */;
INSERT INTO `tenant_branches` VALUES ('br_abmato_abj','ten_abmato','ABJ','Abuja','Abuja, FCT',1,1,'2026-12-25 16:45:19'),('br_abmato_los','ten_abmato','LOS','Lagos','Lagos, Nigeria',1,2,'2026-12-25 16:45:19'),('br_abmato_ogb','ten_abmato','OGB','Ogbomoso','Ogbomoso, Oyo',1,3,'2026-12-25 16:45:19');
/*!40000 ALTER TABLE `tenant_branches` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `tenant_subscriptions`
--

DROP TABLE IF EXISTS `tenant_subscriptions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `tenant_subscriptions` (
  `id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `slug` varchar(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `contact_email` varchar(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `plan` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'STARTER',
  `status` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ACTIVE',
  `primary_currency` varchar(8) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'NGN',
  `branches_json` json DEFAULT NULL,
  `billing_cycle_end` datetime DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `slug` (`slug`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `tenant_subscriptions`
--

LOCK TABLES `tenant_subscriptions` WRITE;
/*!40000 ALTER TABLE `tenant_subscriptions` DISABLE KEYS */;
/*!40000 ALTER TABLE `tenant_subscriptions` ENABLE KEYS */;
UNLOCK TABLES;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

-- Dump completed on 2026-12-29 11:53:16
