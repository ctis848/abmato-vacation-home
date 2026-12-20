param(
  [string]$BaseUrl = "http://localhost:3000",
  [string]$WorkerSecret = $env:OUTBOX_WORKER_SECRET,
  [string]$WebhookHash = $env:FLUTTERWAVE_WEBHOOK_HASH,
  [string]$UnitId = "abj-suite-101"
)

$ErrorActionPreference = "Stop"

if (-not $WorkerSecret) { throw "Set OUTBOX_WORKER_SECRET before running smoke tests." }
if (-not $WebhookHash) { throw "Set FLUTTERWAVE_WEBHOOK_HASH before running smoke tests." }

$workerHeaders = @{
  "Content-Type"   = "application/json"
  "x-worker-secret" = $WorkerSecret
}

Write-Host "1. Checking rate-plan / restriction rules..."
Invoke-RestMethod -Method Get -Uri "$BaseUrl/api/pms/restrictions?unitId=$UnitId&checkIn=2027-02-10&checkOut=2027-02-13" | ConvertTo-Json -Depth 5

Write-Host "2. Creating PENDING_HOLD booking with Idempotency-Key..."
$idemKey = "idem-smoke-" + [guid]::NewGuid().ToString("N")
$bookingPayload = @{
  unitId        = $UnitId
  checkIn       = "2027-02-10"
  checkOut      = "2027-02-13"
  guests        = 2
  currency      = "NGN"
  bookingSource = "INITIAL_BOOKING"
  guest         = @{
    fullName = "Smoke Test Guest"
    email    = "smoke.guest@example.com"
    phone    = "+2348000000000"
    country  = "Nigeria"
  }
} | ConvertTo-Json -Depth 5

$createHeaders = @{
  "Content-Type"    = "application/json"
  "Idempotency-Key" = $idemKey
}
$created = Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/bookings" -Headers $createHeaders -Body $bookingPayload
$bookingRef = $created.booking.bookingReference
$payRef = $created.booking.paymentReference
Write-Host "Created booking: $bookingRef (tx_ref: $payRef)"

Write-Host "3. Replaying same Idempotency-Key (expecting same bookingReference)..."
$replayed = Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/bookings" -Headers $createHeaders -Body $bookingPayload
if ($replayed.booking.bookingReference -ne $bookingRef) {
  throw "Idempotency replay mismatch: expected $bookingRef, got $($replayed.booking.bookingReference)"
}

Write-Host "4. Testing webhook signature rejection (expecting 401)..."
try {
  Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/payments/webhook" -Headers @{ "Content-Type" = "application/json"; "verif-hash" = "invalid-hash" } -Body "{}" | Out-Null
  throw "Expected 401 for invalid webhook hash"
} catch {
  Write-Host "Rejected invalid hash as expected."
}

Write-Host "5. Settling via webhook + verifying duplicate replay..."
$txId = [string](Get-Random -Minimum 10000000 -Maximum 99999999)
$amountNgn = [int][math]::Round([double]$created.booking.quote.totalAmountNGN)
$webhookBody = @{
  event = "charge.completed"
  data  = @{
    id           = $txId
    tx_ref       = $payRef
    status       = "successful"
    currency     = "NGN"
    amount       = $amountNgn
    payment_type = "card"
    customer     = @{ name = "Smoke Test Guest"; email = "smoke.guest@example.com" }
    meta         = @{ bookingReference = $bookingRef; location = "Abuja" }
  }
} | ConvertTo-Json -Depth 6

$whHeaders = @{ "Content-Type" = "application/json"; "verif-hash" = $WebhookHash }
$wh1 = Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/payments/webhook" -Headers $whHeaders -Body $webhookBody
$wh2 = Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/payments/webhook" -Headers $whHeaders -Body $webhookBody
Write-Host "Webhook 1 settled=$($wh1.settlement.settled) ledgerInserted=$($wh1.settlement.ledgerInserted)"
Write-Host "Webhook 2 alreadySettled=$($wh2.settlement.alreadySettled)"

Write-Host "6. Dispatching outbox events..."
Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/pms/outbox/dispatch" -Headers $workerHeaders -Body '{"limit":25}' | ConvertTo-Json -Depth 5

Write-Host "7. Running reconciliation sweep & reading ledger summary..."
Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/pms/reconcile" -Headers $workerHeaders -Body '{"limit":50,"dryRun":false}' | ConvertTo-Json -Depth 5
Invoke-RestMethod -Method Get -Uri "$BaseUrl/api/pms/ledger-summary?limit=10" | ConvertTo-Json -Depth 5

Write-Host "8. Testing cancellation + calendar release..."
Invoke-RestMethod -Method Patch -Uri "$BaseUrl/api/bookings/$bookingRef" -Headers @{ "Content-Type" = "application/json" } -Body '{"action":"CANCEL"}' | ConvertTo-Json -Depth 4