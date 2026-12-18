<?php
declare(strict_types=1);

function manufacturing_sync_skills(mysqli $db, int $corp, int $pilot, int $account): void {
    require_once __DIR__.'/../lmeve/esi/sync-core.php';
    $row = $db->query("SELECT access_token, scopes FROM users WHERE id=$account AND character_id=$pilot
        AND corporation_id=$corp AND is_active=1")->fetch_assoc();
    if (!$row || !in_array('esi-skills.read_skills.v1', explode(' ', $row['scopes'] ?? ''), true))
        api_fail(403, 'Authorize skills on the ESI page first.');
    [$data,$err] = sync_core_get_all(SYNC_CORE_ESI_BASE."/characters/$pilot/skills/".SYNC_CORE_DS, $row['access_token'] ?? '', 1);
    if ($err || empty($data['skills'])) api_fail(($err['status'] ?? 0)===401 ? 401 : 502, 'Could not read skills from EVE. Previous data retained.');
    $levels = [];
    $allowed = $db->query('SELECT DISTINCT skillID FROM EveStaticData.industryActivitySkills WHERE activityID IN (1,8)');
    if (!$allowed || !$allowed->num_rows) api_fail(503, 'Manufacturing skill requirements unavailable.');
    foreach ($allowed as $r) $levels[$r['skillID']] = 0;
    foreach ($data['skills'] as $skill) {
        if (!isset($skill['skill_id'], $skill['active_skill_level'])) api_fail(502,'Incomplete EVE skill data.');
        if (isset($levels[$skill['skill_id']])) $levels[$skill['skill_id']] = (int)$skill['active_skill_level'];
    }
    $json = json_encode($levels);
    $save = $db->prepare('INSERT INTO manufacturing_skills (corporation_id,character_id,levels,synced_at)
        VALUES (?,?,?,UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE levels=VALUES(levels), synced_at=UTC_TIMESTAMP()');
    $save->bind_param('iis',$corp,$pilot,$json);
    if (!$save->execute()) api_fail(500,'Unable to save manufacturing skills.');
}

// Return only matching IDs. The manager never receives the pilot's skill sheet.
function manufacturing_matches(mysqli $db, int $corp, array $products, bool $invent=false, array &$labels=[]): array {
    $names = [];
    foreach (array_slice($products,0,501) as $name) {
        if (is_string($name) && trim($name)!=='' && strlen($name)<=255)
            $names[] = "'".$db->real_escape_string(trim($name))."'";
    }
    if (!$names) return [];
    $source = " FROM EveStaticData.invTypes t
        JOIN EveStaticData.industryActivityProducts p ON t.typeID=p.productTypeID AND p.activityID=1";
    // Keep alternate invention inputs distinct. One complete path must qualify.
    if ($invent) $source .= " JOIN EveStaticData.industryActivityProducts i ON i.productTypeID=p.typeID AND i.activityID=8";
    $path = $invent ? "CONCAT(p.typeID,'/',i.typeID)" : 'p.typeID';
    $condition = " WHERE t.typeName IN (".implode(',', $names).")";
    $query = "SELECT t.typeName,$path typeID,s.skillID,s.level,k.typeName skillName $source
        JOIN EveStaticData.industryActivitySkills s ON s.typeID=p.typeID AND s.activityID=1
        JOIN EveStaticData.invTypes k ON k.typeID=s.skillID $condition";
    if ($invent) $query .= " UNION ALL SELECT t.typeName,$path typeID,s.skillID,s.level,k.typeName skillName $source
        JOIN EveStaticData.industryActivitySkills s ON s.typeID=i.typeID AND s.activityID=8
        JOIN EveStaticData.invTypes k ON k.typeID=s.skillID $condition";
    $rows = $db->query($query);
    if (!$rows) api_fail(503,'Blueprint requirements unavailable.');
    $recipes = [];
    $skillNames=[];
    foreach ($rows as $r) {
        $skillNames[$r['skillID']]=$r['skillName'];
        $recipes[$r['typeName']][$r['typeID']][$r['skillID']] = max((int)$r['level'],
            $recipes[$r['typeName']][$r['typeID']][$r['skillID']]??0);
    }
    foreach ($recipes as $name=>$paths) {
        foreach ($paths as $requirements) {
            $list=[];
            foreach ($requirements as $skill=>$level) $list[]=$skillNames[$skill].' '.(['0','I','II','III','IV','V'][$level]??$level);
            $labels[$name][]=implode(' · ',$list);
        }
        $labels[$name]=implode(' or ',array_unique($labels[$name]));
    }
    $profiles = $db->query("SELECT s.character_id,s.levels FROM manufacturing_skills s
        JOIN members m ON m.character_id=s.character_id AND m.corporation_id=s.corporation_id AND m.is_active=1
        WHERE s.corporation_id=$corp AND s.synced_at >= UTC_TIMESTAMP() - INTERVAL 7 DAY");
    if (!$profiles) api_fail(503,'Skill snapshots unavailable.');
    $matches = array_fill_keys(array_keys($recipes), []);
    foreach ($profiles as $pilot) {
        $levels = json_decode($pilot['levels'],true);
        foreach ($recipes as $name=>$blueprints) {
            foreach ($blueprints as $requirements) {
                foreach ($requirements as $skill=>$level) {
                    if (($levels[$skill] ?? -1) < $level) continue 2;
                }
                $matches[$name][] = (string)$pilot['character_id'];
                break;
            }
        }
    }
    return $matches;
}
