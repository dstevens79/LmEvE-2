<?php
declare(strict_types=1);
require_once __DIR__.'/common.php';

function delivery_key(int $corp,string $purpose): string {
    $key=@file_get_contents('/var/lib/lmeve2/alerts.key');
    if (strlen((string)$key)!==32) throw new RuntimeException('Notification key missing');
    return hash_hmac('sha256',$purpose.':'.$corp,$key,true);
}
function delivery_seal(int $corp,string $purpose,string $value): string {
    $nonce=random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
    return base64_encode($nonce.sodium_crypto_secretbox($value,$nonce,delivery_key($corp,$purpose)));
}
function delivery_open(int $corp,string $purpose,string $sealed): string {
    $raw=base64_decode($sealed,true);
    if (strlen((string)$raw)<41) throw new RuntimeException('Invalid credentials');
    $value=sodium_crypto_secretbox_open(substr($raw,24),substr($raw,0,24),delivery_key($corp,$purpose));
    if ($value===false) throw new RuntimeException('Credential unavailable');
    return $value;
}
function delivery_post(string $url,string $body,array $headers): array {
    $curl=curl_init($url);
    curl_setopt_array($curl,[CURLOPT_POST=>true,CURLOPT_RETURNTRANSFER=>true,CURLOPT_CONNECTTIMEOUT=>4,
        CURLOPT_TIMEOUT=>15,CURLOPT_HTTPHEADER=>$headers,CURLOPT_POSTFIELDS=>$body,CURLOPT_USERAGENT=>'LMeve-2',
        CURLOPT_FOLLOWLOCATION=>false,CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS]);
    $raw=curl_exec($curl);
    $status=(int)curl_getinfo($curl,CURLINFO_HTTP_CODE);
    curl_close($curl);
    return [$status,json_decode((string)$raw,true)];
}
