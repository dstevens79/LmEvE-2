<?php
require_once __DIR__.'/../_lib/channel-access.php';
require_once __DIR__.'/../_lib/eve-mail.php';
[$db,$corp,$input]=channel_request();
$action=$input['action']??'list';
$key=$input['template']??'custom';
if (!isset(MAIL_TEMPLATES[$key])) api_fail(400,'Unknown template');
try {
    if ($action==='disconnect') {
        $db->query("DELETE FROM eve_mail_senders WHERE corporation_id=$corp");
    } elseif ($action==='save' || $action==='send') {
        $subject=trim($input['subject']??'');
        $body=trim($input['body']??'');
        if (!$subject || !$body || strlen($subject)>200 || strlen($body)>9500)
            api_fail(400,'Enter a subject and message within the size limits.');
        if ($action==='save') {
            $s=$db->prepare('REPLACE INTO eve_mail_templates(corporation_id,template_key,subject,body) VALUES(?,?,?,?)');
            $s->bind_param('isss',$corp,$key,$subject,$body);
            $s->execute();
        } else {
            $type=$input['type']??'';
            $to=filter_var($input['to']??0,FILTER_VALIDATE_INT);
            if (!in_array($type,['character','mailing_list'],true) || $to<=0) api_fail(400,'Choose a recipient');
            if ($type==='character' && !$db->query("SELECT 1 FROM members WHERE corporation_id=$corp AND character_id=$to AND is_active=1")->num_rows)
                api_fail(400,'Choose a current corporation member');
            if (!$db->query("SELECT GET_LOCK('lmeve_mail_$corp',0)")->fetch_row()[0]) api_fail(409,'Sender busy');
            $sender=$db->query("SELECT * FROM eve_mail_senders WHERE corporation_id=$corp")->fetch_assoc();
            if (!$sender || (int)$sender['character_id']!==(int)($input['sender']??0)) api_fail(409,'Authorize or reload the sender.');
            $db->query("UPDATE eve_mail_senders SET last_attempt=UTC_TIMESTAMP(),last_result='Pending' WHERE corporation_id=$corp AND (last_attempt IS NULL OR last_attempt<UTC_TIMESTAMP()-INTERVAL 10 SECOND)");
            if (!$db->affected_rows) api_fail(429,'Please wait before sending another message.');
            $status=mail_dispatch($db,$sender,$type,$to,$subject,$body);
            $s=$db->prepare('UPDATE eve_mail_senders SET last_result=? WHERE corporation_id=? AND character_id=?');
            $s->bind_param('sii',$status,$corp,$sender['character_id']);
            $s->execute();
            $db->query("SELECT RELEASE_LOCK('lmeve_mail_$corp')");
        }
    } elseif ($action!=='list') api_fail(400,'Unknown action');
    $sender=$db->query("SELECT character_id,character_name,authorized_at,last_result,last_attempt FROM eve_mail_senders WHERE corporation_id=$corp")->fetch_assoc();
    $templates=MAIL_TEMPLATES;
    foreach ($db->query("SELECT template_key,subject,body FROM eve_mail_templates WHERE corporation_id=$corp") as $t)
        $templates[$t['template_key']]=['subject'=>$t['subject'],'body'=>$t['body']];
    $members=$db->query("SELECT character_id,character_name FROM members WHERE corporation_id=$corp AND is_active=1 ORDER BY character_name");
    $month=$input['month']??gmdate('Y-m');
    if (!preg_match('/^20[0-9]{2}-(0[1-9]|1[0-2])$/D',$month)) api_fail(400,'Invalid month');
    $jobs=$db->query("SELECT t.id,t.item_name,t.quantity,t.status,t.assignee_character_id,m.character_name
        FROM manufacturing_tasks t LEFT JOIN members m ON m.corporation_id=t.corporation_id AND m.character_id=t.assignee_character_id
        WHERE t.corporation_id=$corp AND t.assignee_character_id IS NOT NULL AND
        (DATE_FORMAT(t.created_at,'%Y-%m')='$month' OR DATE_FORMAT(t.completed_at,'%Y-%m')='$month' OR t.status IN ('assigned','in_progress'))
        ORDER BY t.id DESC LIMIT 500");
    $report=$db->query("SELECT COALESCE(m.character_name,CONCAT('Pilot ',t.assignee_character_id)) pilot,
        SUM(DATE_FORMAT(t.created_at,'%Y-%m')='$month') assigned,
        SUM(IF(DATE_FORMAT(t.completed_at,'%Y-%m')='$month',1,0)) completed,
        SUM(IF(DATE_FORMAT(t.completed_at,'%Y-%m')='$month',t.quantity,0)) units
        FROM manufacturing_tasks t LEFT JOIN members m ON m.corporation_id=t.corporation_id AND m.character_id=t.assignee_character_id
        WHERE t.corporation_id=$corp AND t.assignee_character_id IS NOT NULL AND t.status<>'cancelled'
        GROUP BY t.assignee_character_id,m.character_name HAVING assigned+completed>0 ORDER BY completed DESC,pilot");
    api_respond(['ok'=>true,'sender'=>$sender,'templates'=>$templates,'status'=>$status??null,'month'=>$month,
        'members'=>$members->fetch_all(MYSQLI_ASSOC),'jobs'=>$jobs->fetch_all(MYSQLI_ASSOC),'activity'=>$report->fetch_all(MYSQLI_ASSOC)]);
} catch (Throwable $e) { api_fail(500,'EVE Mail operation failed. Check sender authorization and the server configuration.'); }
