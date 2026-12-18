<?php
declare(strict_types=1);
require_once __DIR__ . '/../_lib/corporation-scope.php';

$user = api_require_auth();
session_write_close();
header('Cache-Control: no-store');
require_once __DIR__ . '/../_lib/manufacturing-skills.php';
$method = $_SERVER['REQUEST_METHOD'] ?? '';
if ($method !== 'POST') api_fail(405, 'Method not allowed');
$body = api_read_json();
$corp = api_page_corporation_id($user);
$pilot = (int)($user['character_id'] ?? 0);
if ($pilot <= 0 || $corp <= 0 || ($user['auth_method'] ?? '') !== 'esi') api_fail(403, 'Sign in as an EVE pilot in a managed corporation');
$db = api_connect([]);
$cfg = api_get_db_config([]);
api_select_db($db, $cfg['database']);
api_require_managed_page_corporation($db, $corp);
$manager = api_can_manage_manufacturing($user);
$action = (string)($body['action'] ?? 'list');

function manufacturing_member(mysqli $db, int $corp, array $body): int {
    $actor = filter_var($body['characterId'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    if (!$actor) api_fail(400, 'Select a corporation member');
    $member = $db->prepare('SELECT 1 FROM members WHERE corporation_id=? AND character_id=? AND is_active=1');
    if (!$member) api_fail(500, 'Unable to check the corporation roster');
    $member->bind_param('ii', $corp, $actor);
    if (!$member->execute() || !$member->get_result()->fetch_row()) api_fail(400, 'Select a corporation member');
    $member->close();
    return $actor;
}

if ($action === 'matches') {
    if (!$manager) api_fail(403,'Manufacturing management privileges required');
    $labels=[];
    $matches=manufacturing_matches($db,$corp,(array)($body['products'] ?? []),!empty($body['invent']),$labels);
    api_respond(['ok'=>true,'matches'=>$matches,'requirements'=>$labels]);
}
require_once __DIR__.'/../_lib/assignment-credit.php';
if ($action==='credit') {
    if (!$manager || (int)($body['corporationId']??0)!==$corp) api_fail(403,'Manager of this corporation required.');
    credit_task($db,$corp,$pilot,$body);
} elseif ($action === 'syncSkills') {
    manufacturing_sync_skills($db,$corp,$pilot,(int)$user['id']);
} elseif ($action === 'create') {
    if (!$manager) api_fail(403, 'Manufacturing management privileges required');
    $name = trim((string)($body['itemName'] ?? ''));
    $quantity = filter_var($body['quantity'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 1000000000]]);
    if ($name === '' || strlen($name) > 255 || !$quantity) api_fail(400, 'Enter an item name and a positive quantity');
    $assignee = isset($body['characterId']) ? manufacturing_member($db, $corp, $body) : null;
    $status = $assignee ? 'assigned' : 'unassigned';
    $stmt = $db->prepare('INSERT INTO manufacturing_tasks
        (corporation_id,item_name,quantity,created_by_character_id,assignee_character_id,status,created_at) VALUES (?,?,?,?,?,?,UTC_TIMESTAMP())');
    if (!$stmt) api_fail(500, 'Manufacturing work is unavailable');
    $stmt->bind_param('isiiis', $corp, $name, $quantity, $pilot, $assignee, $status);
    if (!$stmt->execute()) api_fail(500, 'Unable to create manufacturing work');
} elseif (in_array($action, ['claim', 'start', 'complete', 'cancel', 'assign'], true)) {
    $id = filter_var($body['id'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    if (!$id) api_fail(400, 'Task ID required');
    if (in_array($action, ['cancel', 'assign'], true) && !$manager) api_fail(403, 'Manufacturing management privileges required');
    $actor = $pilot;
    if ($action === 'assign') $actor = manufacturing_member($db, $corp, $body);
    $updates = [
        'claim' => ["SET assignee_character_id=?, status='assigned', created_at=UTC_TIMESTAMP()", "AND status='unassigned' AND assignee_character_id IS NULL"],
        'assign' => ["SET assignee_character_id=?, status='assigned', created_at=UTC_TIMESTAMP()", "AND status IN ('unassigned','assigned')"],
        'start' => ["SET status='in_progress', started_at=UTC_TIMESTAMP()", "AND assignee_character_id=? AND status='assigned'"],
        'complete' => ["SET status='completed', completed_at=UTC_TIMESTAMP()", "AND assignee_character_id=? AND status='in_progress'"],
        'cancel' => ["SET status='cancelled'", "AND status IN ('unassigned','assigned','in_progress')
            AND NOT EXISTS(SELECT 1 FROM industry_credits WHERE corporation_id=$corp AND task_id=$id)"],
    ];
    [$set, $where] = $updates[$action];
    $stmt = $db->prepare("UPDATE manufacturing_tasks $set WHERE id=? AND corporation_id=? $where");
    if (!$stmt) api_fail(500, 'Manufacturing work is unavailable');
    if ($action === 'claim' || $action === 'assign') $stmt->bind_param('iii', $actor, $id, $corp);
    elseif ($action === 'cancel') $stmt->bind_param('ii', $id, $corp);
    else $stmt->bind_param('iii', $id, $corp, $pilot);
    if (!$stmt->execute()) api_fail(500, 'Unable to update manufacturing work');
    if ($stmt->affected_rows !== 1) api_fail(409, 'This task changed or is no longer available');
} elseif ($action !== 'list') {
    api_fail(400, 'Unknown manufacturing action');
}

require_once __DIR__.'/../_lib/dataset-revisions.php';
if ($action!=='list') dataset_changed($db,$corp,'assignments');
$query = "SELECT t.id,t.item_name,t.quantity,t.status,t.assignee_character_id,t.created_at,t.started_at,t.completed_at,
                 m.character_name AS assignee_name
          FROM manufacturing_tasks t
          LEFT JOIN members m ON m.corporation_id=t.corporation_id AND m.character_id=t.assignee_character_id
          WHERE t.corporation_id=$corp" . ($manager ? '' : " AND (t.assignee_character_id=$pilot OR t.status='unassigned')") .
          " ORDER BY (t.status IN ('completed','cancelled')), t.id DESC LIMIT 500";
$result = $db->query($query);
if (!$result) api_fail(500, 'Manufacturing work is unavailable');
$tasks=$result->fetch_all(MYSQLI_ASSOC);
attach_credits($db,$corp,$tasks,$manager);
$typeIds=[];
if ($tasks) {
    $names=array_map(static function($task) use ($db) {return "'".$db->real_escape_string(trim($task['item_name']))."'";},$tasks);
    $items=$db->query('SELECT typeID,typeName FROM EveStaticData.invTypes WHERE typeName IN ('.implode(',',$names).')');
    if ($items) foreach ($items as $item) $typeIds[strtolower($item['typeName'])]=(int)$item['typeID'];
    foreach ($tasks as &$task) $task['type_id']=$typeIds[strtolower(trim($task['item_name']))]??null;
    unset($task);
}
$roster = [];
$customRoles=[];
$titleAccess=null;
$productIds=[];
$products = [];
$last = $db->query("SELECT synced_at FROM manufacturing_skills WHERE corporation_id=$corp AND character_id=$pilot");
$synced = $last ? ($last->fetch_row()[0] ?? null) : null;
if ($manager) {
    $grant=$db->query("SELECT scopes FROM corporation_esi_grants WHERE corporation_id=$corp");
    $titleAccess=$grant && in_array('esi-corporations.read_titles.v1',explode(' ',$grant->fetch_row()[0]??''),true);
    $catalog=$db->query("SELECT names FROM corporation_title_catalog WHERE corporation_id=$corp");
    $titleNames=$catalog ? ($catalog->fetch_row()[0]??null) : null;
    foreach (json_decode($titleNames??'[]',true) as $title) $customRoles['title:'.$title]=$title;
    $members = $db->query("SELECT m.character_id, m.character_name, m.titles,
        (s.synced_at >= UTC_TIMESTAMP() - INTERVAL 7 DAY) AS checked
        FROM members m LEFT JOIN manufacturing_skills s ON s.character_id=m.character_id AND s.corporation_id=m.corporation_id
        WHERE m.corporation_id=$corp AND m.is_active=1 ORDER BY m.character_name");
    if ($members) foreach ($members as $m) {
        $roles=[];
        $titles=json_decode($m['titles']??'[]',true)?:[];
        foreach ($titles as $title) {
            if (!is_string($title) || $title==='') continue;
            $customRoles['title:'.$title]=$title;
            $roles[]='title:'.$title;
        }
        $roster[]=['character_id'=>(string)$m['character_id'],'character_name'=>$m['character_name'],
            'roles'=>array_values(array_unique(array_filter($roles,'is_string'))),'checked'=>(bool)$m['checked']];
    }
    $catalog=$db->query('SELECT DISTINCT t.typeID,t.typeName FROM EveStaticData.industryActivityProducts p
        JOIN EveStaticData.invTypes t ON t.typeID=p.productTypeID WHERE p.activityID=1 AND t.published=1 ORDER BY t.typeName');
    if ($catalog) foreach ($catalog as $row) {
        $products[]=$row['typeName'];
        $productIds[]=(int)$row['typeID'];
    }
}
api_respond(['ok' => true, 'rows'=>$tasks,'productIds'=>$productIds,'customRoles'=>(object)$customRoles,'titleAccess'=>$titleAccess,'titlesSynced'=>isset($titleNames), 'canManage' => $manager, 'roster' => $roster,'products'=>$products,'synced'=>$synced]);
