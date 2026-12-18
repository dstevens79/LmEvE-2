<?php
declare(strict_types=1);
require_once __DIR__.'/../_lib/corporation-scope.php';
require_once __DIR__.'/esi/sync-core.php';
$user=api_require_auth();
session_write_close();
header('Cache-Control: no-store');
if ($_SERVER['REQUEST_METHOD'] !== 'POST') api_fail(405,'POST required');
$pilot=(int)($user['character_id']??0);
$corp=api_page_corporation_id($user);
if (!$corp || !$pilot || $user['auth_method']!=='esi') api_fail(403,'A corporation pilot is required');
$db=api_connect([]);
api_select_db($db,api_get_db_config([])['database']);
api_require_managed_page_corporation($db,$corp);
$manager=api_can_manage_manufacturing($user) || !empty($user['role_permissions']['canManageMining']) || !empty($user['role_permissions']['canManageCorp']);
if (stripos($_SERVER['CONTENT_TYPE']??'','application/json')!==0) api_fail(415,'Use JSON for PI requests.');
$body=api_read_json();
$action=$body['action']??'list';
if ((int)($body['corporationId']??0)!==$corp) api_fail(409,'Reload your corporation.');
$types=[]; $recipes=[];
$tiers=[1032=>0,1033=>0,1035=>0,1042=>1,1034=>2,1040=>3,1041=>4];
$catalog=$db->query("SELECT DISTINCT t.typeID,t.typeName,t.groupID FROM EveStaticData.planetSchematicsTypeMap p
 JOIN EveStaticData.invTypes t ON t.typeID=p.typeID ORDER BY t.typeName");
if (!$catalog) api_fail(503,'Install the PI schematics in the static database.');
foreach ($catalog as $t) {
  $id=(int)$t['typeID'];
  $types[$id]=['typeId'=>$id,'name'=>$t['typeName'],'tier'=>$tiers[$t['groupID']]??0];
}
if ($action==='sync') {
  $account=(int)$user['id'];
  $row=$db->query("SELECT access_token,scopes FROM users WHERE id=$account AND character_id=$pilot AND corporation_id=$corp AND is_active=1")->fetch_assoc();
  if (!$row || !in_array('esi-planets.manage_planets.v1',explode(' ',$row['scopes']),true)) api_fail(403,'Authorize PI first.');
  if (!$db->query("SELECT GET_LOCK('pi_sync_$pilot',0)")->fetch_row()[0]) api_fail(409,'PI sync already running');
  $read=static function(string $path) use ($row,$pilot) {
    [$result,$err]=sync_core_get_all(SYNC_CORE_ESI_BASE.'/characters/'.$pilot.'/planets/'.$path.SYNC_CORE_DS,$row['access_token'],1);
    if ($err) api_fail($err['status']===401?401:502,'EVE could not return a full colony snapshot. The previous estimates are unchanged.');
    return $result;
  };
  $data=$db->query('SELECT p.schematicID,p.typeID,p.quantity,s.cycleTime FROM EveStaticData.planetSchematicsTypeMap p
    JOIN EveStaticData.planetSchematics s ON s.schematicID=p.schematicID WHERE p.isInput=0 AND s.cycleTime>0');
  if (!$data) api_fail(503,'PI recipes unavailable');
  foreach ($data as $r) $recipes[$r['schematicID']]=$r;
  $rates=[];
  foreach ($read('') as $planet) {
    $detail=$read((int)$planet['planet_id'].'/');
    if (!isset($detail['pins'],$detail['routes'])) api_fail(502,'Incomplete colony data');
    $routes=[];
    foreach ($detail['routes'] as $route) $routes[$route['source_pin_id']][$route['content_type_id']]=true;
    foreach ($detail['pins'] as $pin) {
      $pinId=$pin['pin_id'];
      $recipe=$recipes[$pin['schematic_id']??$pin['factory_details']['schematic_id']??0]??null;
      $extractor=$pin['extractor_details']??[];
      if ($recipe) {
        $id=(int)$recipe['typeID'];
        $rate=3600*$recipe['quantity']/$recipe['cycleTime'];
      } elseif (!empty($extractor['cycle_time']) && strtotime($pin['expiry_time']??'')>time()) {
        $id=(int)($extractor['product_type_id']??0);
        $rate=3600*($extractor['qty_per_cycle']??0)/$extractor['cycle_time'];
      } else continue;
      if (isset($routes[$pinId][$id])) $rates[$id]=($rates[$id]??0)+$rate;
    }
  }
  $json=json_encode($rates);
  $stmt=$db->prepare('INSERT INTO pi_output_snapshots VALUES(?,?,?,UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE rates=VALUES(rates), synced_at=UTC_TIMESTAMP()');
  $stmt->bind_param('iis',$corp,$pilot,$json);
  if (!$stmt->execute()) api_fail(500,'Could not save PI estimates');
} elseif ($action!=='list') {
  if (!$manager) api_fail(403,'PI management permission required');
  if ($action==='deliver') {
    $id=(int)($body['id']??0);
    $qty=$body['quantity']??null;
    $key=$body['requestId']??'';
    $notes=trim((string)($body['notes']??''));
    if (!is_int($qty) || $qty<1 || $qty>1000000000 || strlen($notes)>500 || !preg_match('/^[a-f0-9]{32}$/D',$key))
      api_fail(400,'Check the quantity and notes.');
    $stmt=$db->prepare("INSERT INTO pi_deliveries
      (corporation_id,assignment_id,quantity,amount,notes,created_at,recorded_by,request_id)
      SELECT corporation_id,id,?,rate*?,?,UTC_TIMESTAMP(),?,? FROM pi_assignments
      WHERE corporation_id=? AND id=? AND status='active'");
    $stmt->bind_param('iisisii',$qty,$qty,$notes,$pilot,$key,$corp,$id);
  } elseif ($action==='rate') {
    $type=(int)($body['typeId']??0);
    $rate=$body['rate']??null;
    if (!isset($types[$type]) || !is_numeric($rate) || $rate<0 || $rate>1e14) api_fail(400,'Check the PI rate.');
    $stmt=$db->prepare('INSERT INTO pi_rates VALUES(?,?,?,UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE rate=VALUES(rate),updated_at=UTC_TIMESTAMP()');
    $stmt->bind_param('iid',$corp,$type,$rate);
  } elseif ($action==='hangar') {
    $division=(int)($body['hangarDivision']??0);
    $name=trim((string)($body['hangarName']??''));
    if ($division<1 || $division>7 || strlen($name)>128) api_fail(400,'Check the hangar division and name.');
    $stmt=$db->prepare('INSERT INTO pi_hangars VALUES(?,?,?) ON DUPLICATE KEY UPDATE division=VALUES(division),name=VALUES(name)');
    $stmt->bind_param('iis',$corp,$division,$name);
  } elseif ($action==='create') {
    $target=(int)($body['pilotId']??0);
    $type=(int)($body['componentTypeId']??0);
    $quota=(int)($body['monthlyQuota']??0);
    $rate=(float)($body['payoutPerUnit']??0);
    if (!isset($types[$type]) || $quota<=0 || $quota>1000000000 || $rate<0 || $rate>1e14 || !$db->query("SELECT 1 FROM members WHERE corporation_id=$corp AND character_id=$target AND is_active=1")->num_rows)
      api_fail(400,'Select a current member, PI product and valid quota.');
    $stmt=$db->prepare('INSERT INTO pi_assignments (corporation_id,pilot_id,type_id,quota,rate,created_at) VALUES(?,?,?,?,?,UTC_TIMESTAMP())');
    $stmt->bind_param('iiiid',$corp,$target,$type,$quota,$rate);
  } elseif (in_array($action,['delete','pause','activate'],true)) {
    $id=(int)($body['id']??0);
    $status=$action==='pause'?'paused':'active';
    $sql=$action==='delete'?'DELETE FROM pi_assignments':"UPDATE pi_assignments SET status='$status'";
    $stmt=$db->prepare($sql.' WHERE corporation_id=? AND id=?');
    $stmt->bind_param('ii',$corp,$id);
  } else api_fail(400,'Invalid request');
  if (!$stmt->execute() || (!$stmt->affected_rows && !in_array($action,['rate','hangar'],true)))
    api_fail(409,'Could not save. Refresh before retrying. Pause assignments with recorded deliveries instead of deleting them.');
}
if ($action!=='list') dataset_changed($db,$corp,'pi');
$filter=$manager?'':" AND a.pilot_id=$pilot";
$res=$db->query("SELECT a.*,m.character_name,s.synced_at,s.rates FROM pi_assignments a
 LEFT JOIN members m ON m.corporation_id=a.corporation_id AND m.character_id=a.pilot_id
 LEFT JOIN pi_output_snapshots s ON s.corporation_id=a.corporation_id AND s.pilot_id=a.pilot_id
 WHERE a.corporation_id=$corp $filter ORDER BY a.id DESC");
if (!$res) api_fail(500,'Could not read assignments');
$rows=[];
foreach ($res as $r) {
  $id=(int)$r['type_id'];
  $fresh=$r['synced_at'] && strtotime($r['synced_at'].' UTC')>time()-86400;
  $rows[]=['id'=>(string)$r['id'],'pilotId'=>$r['pilot_id'],'characterId'=>$r['pilot_id'],'pilotName'=>$r['character_name']??'Former member',
    'componentTypeId'=>$id,'componentName'=>$types[$id]['name']??"Type $id",'componentTier'=>$types[$id]['tier']??0,
    'monthlyQuota'=>(int)$r['quota'],'payoutPerUnit'=>(float)$r['rate'],'assignedDate'=>str_replace(' ','T',$r['created_at']).'Z',
    'status'=>$r['status'],'checked'=>$r['synced_at'],'hourly'=>$fresh?(json_decode($r['rates'],true)[$id]??0):null];
}
$deliveries=[]; $defaults=[];
foreach ($db->query("SELECT d.*,a.pilot_id,a.type_id,m.character_name FROM pi_deliveries d
 JOIN pi_assignments a ON a.id=d.assignment_id AND a.corporation_id=d.corporation_id
 LEFT JOIN members m ON m.corporation_id=a.corporation_id AND m.character_id=a.pilot_id
 WHERE a.corporation_id=$corp $filter ORDER BY d.id DESC") as $d) {
  $id=(int)$d['type_id'];
  $deliveries[]=['id'=>(string)$d['id'],'assignmentId'=>(string)$d['assignment_id'],'pilotId'=>$d['pilot_id'],
    'characterId'=>$d['pilot_id'],'pilotName'=>$d['character_name']??'Former member','componentTypeId'=>$id,
    'componentName'=>$types[$id]['name']??"Type $id",'quantity'=>(int)$d['quantity'],'payoutAmount'=>(float)$d['amount'],
    'verifiedByESI'=>false,'notes'=>$d['notes'],'deliveryDate'=>str_replace(' ','T',$d['created_at']).'Z'];
}
foreach ($db->query("SELECT * FROM pi_rates WHERE corporation_id=$corp") as $r)
  $defaults[$r['type_id']]=['defaultRate'=>(float)$r['rate']];
$hangar=$db->query("SELECT division,name FROM pi_hangars WHERE corporation_id=$corp")->fetch_assoc();
api_respond(['ok'=>true,'deliveries'=>$deliveries,'defaults'=>$defaults,
 'hangar'=>['hangarName'=>$hangar['name']??'','hangarDivision'=>(int)($hangar['division']??2)],'canManage'=>$manager,'rows'=>$rows,'types'=>array_values($types)]);
