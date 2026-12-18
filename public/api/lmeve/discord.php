<?php
require_once __DIR__.'/../_lib/channel-access.php';
require_once __DIR__.'/../_lib/discord.php';
[$db,$corp,$input]=channel_request();
$action=$input['action']??'list';
$id=(int)($input['id']??0);
try {
    if ($action==='save') {
        $url=trim($input['url']??'');
        $name=trim($input['name']??'');
        $format=trim($input['format']??'');
        if (!$name || strlen($name)>80 || strlen($format)>500 || substr_count($format,'{message}')!==1)
            api_fail(400,'Use a short name and include {message} once in the format.');
        if ($url!=='' && !discord_valid($url)) api_fail(400,'Paste a Discord webhook URL from discord.com.');
        $secret=$url!==''?delivery_seal($corp,'discord',$url):null;
        if ($id) {
            $s=$db->prepare("UPDATE discord_hooks SET name=?,format_text=?,webhook=COALESCE(?,webhook),last_result=NULL,last_attempt=NULL WHERE corporation_id=? AND id=?");
            $s->bind_param('sssii',$name,$format,$secret,$corp,$id);
        } else {
            if (!$secret) api_fail(400,'Webhook URL required');
            $s=$db->prepare('INSERT INTO discord_hooks(corporation_id,name,webhook,format_text) VALUES(?,?,?,?)');
            $s->bind_param('isss',$corp,$name,$secret,$format);
        }
        $s->execute();
    } elseif ($action==='delete') {
        $db->query("DELETE FROM discord_hooks WHERE corporation_id=$corp AND id=$id");
    } elseif ($action==='send') {
        $message=trim($input['message']??'');
        if ($message==='' || strlen($message)>1500) api_fail(400,'Enter a message up to 1500 bytes.');
        $hook=$db->query("SELECT * FROM discord_hooks WHERE corporation_id=$corp AND id=$id")->fetch_assoc();
        if (!$hook) api_fail(404,'Unknown webhook');
        $db->query("UPDATE discord_hooks SET last_attempt=UTC_TIMESTAMP(),last_result='Pending' WHERE corporation_id=$corp AND id=$id AND (last_attempt IS NULL OR last_attempt<UTC_TIMESTAMP()-INTERVAL 5 SECOND)");
        if (!$db->affected_rows) api_fail(429,'Please wait before sending again.');
        $status=discord_dispatch($hook,$message);
        $s=$db->prepare('UPDATE discord_hooks SET last_result=? WHERE corporation_id=? AND id=?');
        $s->bind_param('sii',$status,$corp,$id);
        $s->execute();
    } elseif ($action!=='list') api_fail(400,'Unknown action');
    $hooks=$db->query("SELECT id,name,format_text,last_attempt,last_result FROM discord_hooks WHERE corporation_id=$corp ORDER BY name");
    api_respond(['ok'=>true,'hooks'=>$hooks->fetch_all(MYSQLI_ASSOC),'status'=>$status??null]);
} catch (Throwable $e) {
    api_fail(500,$e->getCode()===1062?'Choose a unique webhook name.':'Discord operation failed. Check the saved webhook and server configuration.');
}
