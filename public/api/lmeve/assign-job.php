<?php
http_response_code(410);
header('Cache-Control: no-store');
header('Content-Type: application/json');
echo json_encode(['ok'=>false,'error'=>'Retired endpoint. Reload LMeve to use the current workflow.']);
