<?php
require_once __DIR__.'/delivery.php';
function discord_valid(string $url): bool {
    return (bool)preg_match('~^https://discord\.com/api/webhooks/[0-9]{15,22}/[a-zA-Z0-9._-]{30,200}$~D',$url);
}
function discord_dispatch(array $hook,string $message,?callable $post=null): string {
    $post=$post??'delivery_post';
    $url=delivery_open((int)$hook['corporation_id'],'discord',$hook['webhook']);
    if (!discord_valid($url)) throw new RuntimeException('Webhook unavailable');
    $text=str_replace('{message}',$message,$hook['format_text']);
    if (strlen($text)>2000) return 'Message too long';
    [$code,$data]=$post($url.'?wait=true',json_encode(['content'=>$text,'allowed_mentions'=>['parse'=>[]]],JSON_THROW_ON_ERROR),['Content-Type: application/json']);
    if ($code===200 && !empty($data['id'])) return 'Delivered';
    return $code?'Discord rejected delivery (HTTP '.$code.')':'No delivery confirmation';
}
