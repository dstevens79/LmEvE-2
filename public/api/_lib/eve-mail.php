<?php
require_once __DIR__.'/delivery.php';
const MAIL_TEMPLATES=[
 'assignment'=>['subject'=>'New production job · {item}','body'=>"Hello {pilot},\n\nYou have received a new job for {quantity} × {item}. See Manufacturing in LMeve."],
 'completion'=>['subject'=>'Production completed · {item}','body'=>'{pilot} completed job #{job} for {quantity} × {item}.'],
 'activity'=>['subject'=>'Pilot job activity · {month}','body'=>"Production assignments for {month}\n\n{report}"],
 'custom'=>['subject'=>'Corporation update','body'=>'']
];
function mail_store_sender(mysqli $db,int $corp,int $pilot,string $name,string $access,string $refresh,int $expires): void {
    $sealed=delivery_seal($corp,'mail',json_encode(compact('access','refresh','expires'),JSON_THROW_ON_ERROR));
    $s=$db->prepare('REPLACE INTO eve_mail_senders(corporation_id,character_id,character_name,grant_data,authorized_at) VALUES(?,?,?,?,UTC_TIMESTAMP())');
    $s->bind_param('iiss',$corp,$pilot,$name,$sealed);
    if (!$s->execute()) throw new RuntimeException('Cannot store sender');
}
function mail_dispatch(mysqli $db,array $row,string $type,int $to,string $subject,string $body,?callable $post=null): string {
    $post=$post??'delivery_post';
    $corp=(int)$row['corporation_id']; $sender=(int)$row['character_id'];
    $grant=json_decode(delivery_open($corp,'mail',$row['grant_data']),true,512,JSON_THROW_ON_ERROR);
    if ($grant['expires']<time()+90) {
        $cfg=api_get_esi_config();
        [$code,$data]=$post('https://login.eveonline.com/v2/oauth/token',
            http_build_query(['grant_type'=>'refresh_token','refresh_token'=>$grant['refresh']]),
            ['Authorization: Basic '.base64_encode($cfg['clientId'].':'.$cfg['clientSecret']),'Content-Type: application/x-www-form-urlencoded']);
        if ($code!==200 || empty($data['access_token'])) return 'Renew EVE Mail authorization';
        $grant=['access'=>$data['access_token'],'refresh'=>$data['refresh_token']??$grant['refresh'],'expires'=>time()+(int)$data['expires_in']];
        $sealed=delivery_seal($corp,'mail',json_encode($grant,JSON_THROW_ON_ERROR));
        $s=$db->prepare("UPDATE eve_mail_senders SET grant_data=? WHERE corporation_id=? AND character_id=? AND BINARY grant_data=?");
        $s->bind_param('siis',$sealed,$corp,$sender,$row['grant_data']);
        $s->execute();
        if (!$s->affected_rows) return 'Sender changed. Reload before sending.';
    }
    $payload=['subject'=>$subject,'approved_cost'=>0,'body'=>str_replace("\n",'<br>',htmlspecialchars($body,ENT_QUOTES,'UTF-8')),
        'recipients'=>[['recipient_id'=>$to,'recipient_type'=>$type]]];
    if (strlen($payload['body'])>10000) return 'Message exceeds the EVE Mail size limit';
    [$code,$data]=$post("https://esi.evetech.net/latest/characters/$sender/mail/?datasource=tranquility",
        json_encode($payload,JSON_THROW_ON_ERROR),['Authorization: Bearer '.$grant['access'],'Content-Type: application/json']);
    if ($code===201 && is_numeric($data)) return 'Delivered';
    return $code?'EVE rejected delivery (HTTP '.$code.')':'No delivery confirmation';
}
