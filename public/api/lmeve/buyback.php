<?php
declare(strict_types=1);
require_once __DIR__.'/../_lib/corporation-scope.php';
require_once __DIR__.'/../_lib/buyback.php';
header('Cache-Control: private, no-store');
$user=api_require_auth();
session_write_close();
if ($_SERVER['REQUEST_METHOD']!=='POST' || stripos($_SERVER['CONTENT_TYPE']??'','application/json')!==0) api_fail(405,'JSON POST required');
$body=api_read_json();
$action=$body['action']??'list';
$db=api_connect([]);api_select_db($db,api_get_db_config()['database']);
$pilot=($user['auth_method']??'')==='esi'?(int)$user['character_id']:0;
$corp=(int)($user['corporation_id']??0);
try {
    if(!$corp || !report_rows($db,"SELECT 1 FROM corporations WHERE corporation_id=$corp AND is_active=1")) $corp=0;
    if($corp) api_page_corporation_id($user,$corp);
    $admin=$corp && (api_is_eve_director($user)||api_is_site_admin($user)||in_array($user['role']??'',['corp_director','corp_admin'],true));
    if (!in_array($action,['list','quote'],true)) {
        if (!$corp || (int)($body['corp']??0)!==$corp) api_fail(403,'Open Buyback for your registered corporation.');
        if (!$admin && $action!=='create') api_fail(403,'Buyback management required.');
    }
    $settings=report_rows($db,"SELECT * FROM buyback_settings WHERE corporation_id=$corp")[0]??
        ['recipient'=>'','percent_rate'=>90,'source'=>'average','hub'=>'Jita'];
    if (in_array($action,['quote','create'],true)){
        $quote=buyback_quote($db,$corp,$settings,(string)($body['text']??''));
        $encoded=json_encode($quote,JSON_THROW_ON_ERROR);
        $digest=hash('sha256',$encoded);
        if ($action==='quote') api_respond(['ok'=>true,'quote'=>$quote,'digest'=>$digest,'request'=>bin2hex(random_bytes(16))]);
        if (!$pilot || !$settings['recipient'] || !$quote['total'] || $quote['missing']) api_fail(400,'A pilot, recipient and complete prices are required.');
        if (!hash_equals($digest,(string)($body['digest']??''))) api_fail(409,'The quote changed. Calculate again.');
        $request=(string)($body['request']??'');
        if (!preg_match('/^[a-f0-9]{32}$/D',$request)) api_fail(400,'Recalculate the quote.');
        $reference=bin2hex(random_bytes(16));
        buyback_execute($db,"INSERT INTO buyback_contracts VALUES(?,?,?,?,?,?,?,'new',UTC_TIMESTAMP(),UTC_TIMESTAMP(),?)
            ON DUPLICATE KEY UPDATE request_id=request_id",'iisssssi',$corp,$pilot,$reference,$request,$user['character_name'],$settings['recipient'],$encoded,$pilot);
    } elseif ($action==='settings'){
        $name=trim((string)($body['recipient']??''));$rate=$body['percent_rate']??null;
        $side=$body['source']??'';$hub=$body['hub']??'';
        if (!$name || strlen($name)>128 || !is_numeric($rate) || $rate<0 || $rate>100 ||
            !isset(BUYBACK_HUBS[$hub]) || !in_array($side,['buy','sell','average'],true)) api_fail(400,'Check recipient, percentage and price source.');
        buyback_execute($db,'INSERT INTO buyback_settings VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE recipient=VALUES(recipient),
           percent_rate=VALUES(percent_rate),source=VALUES(source),hub=VALUES(hub)','isdss',$corp,$name,$rate,$side,$hub);
        api_respond(['ok'=>true]);
    } elseif ($action==='search'){
        $query='%'.trim((string)($body['query']??'')).'%';
        $rows=buyback_execute($db,"SELECT t.typeID id,t.typeName name,b.manual_price,b.percent_rate,b.excluded,p.price,p.captured,
              m.average_price,m.last_updated FROM EveStaticData.invTypes t
              LEFT JOIN buyback_items b ON b.corporation_id=? AND b.type_id=t.typeID
              LEFT JOIN buyback_prices p ON p.type_id=t.typeID AND p.hub=? AND p.side=?
              LEFT JOIN market_prices m ON m.type_id=t.typeID
              WHERE t.published=1 AND t.typeName LIKE ? ORDER BY b.type_id IS NULL,t.typeName LIMIT 60",
              'isss',$corp,$settings['hub'],$settings['source'],$query)->get_result()->fetch_all(MYSQLI_ASSOC);
        api_respond(['ok'=>true,'items'=>$rows]);
    } elseif ($action==='item' || $action==='refresh'){
        $id=(int)($body['id']??0);
        if (!report_rows($db,"SELECT 1 FROM EveStaticData.invTypes WHERE typeID=$id AND published=1")) api_fail(400,'Invalid item.');
        if ($action==='refresh') buyback_refresh($db,$id,$settings);
        else {
            $price=$body['price']??null;$rate=$body['rate']??null;$exclude=(int)!empty($body['excluded']);
            if (($price!==null && (!is_numeric($price)||$price<=0||$price>=1e15)) ||
                ($rate!==null && (!is_numeric($rate)||$rate<0||$rate>100))) api_fail(400,'Check override amounts.');
            buyback_execute($db,'INSERT INTO buyback_items VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE
              manual_price=VALUES(manual_price),percent_rate=VALUES(percent_rate),excluded=VALUES(excluded)','iiddi',$corp,$id,$price,$rate,$exclude);
        }
        api_respond(['ok'=>true]);
    } elseif ($action==='advance'){
        $from=$body['from']??'';
        $to=['new'=>'waiting_on_pilot','waiting_on_pilot'=>'awaiting_payment','awaiting_payment'=>'completed'][$from]??null;
        if (!$to) api_fail(400,'Invalid transition.');
        $stmt=buyback_execute($db,'UPDATE buyback_contracts SET status=?,changed=UTC_TIMESTAMP(),changed_by=?
            WHERE corporation_id=? AND reference=? AND status=?','siiss',$to,$pilot,$corp,$body['reference'],$from);
        if (!$stmt->affected_rows) api_fail(409,'Status changed. Refresh the list.');
    } elseif ($action!=='list') api_fail(400,'Unknown action.');
    $where=$admin?'':" AND pilot_id=$pilot";
    $offset=$action==='list'?max(0,(int)($body['offset']??0)):0;
    $orders=$corp&&($pilot||$admin)?report_rows($db,"SELECT reference,pilot_name,recipient,quote,status,created,changed
        FROM buyback_contracts WHERE corporation_id=$corp $where ORDER BY created DESC,reference DESC LIMIT 51 OFFSET $offset"):[];
    $more=count($orders)>50;if($more)array_pop($orders);
    foreach($orders as &$order) $order['quote']=json_decode($order['quote'],true);
    api_respond(compact('corp','settings','admin','orders','more')+['ok'=>true,'hubs'=>array_keys(BUYBACK_HUBS),'canSubmit'=>(bool)($pilot&&$corp)]);
} catch(InvalidArgumentException $e){api_fail(400,$e->getMessage());}
catch(Throwable $e){error_log('Buyback: '.$e->getMessage());api_fail(503,'Buyback unavailable. Check the application schema, SDE and pricing sync.');}
