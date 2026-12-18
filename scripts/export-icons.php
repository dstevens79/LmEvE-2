<?php
declare(strict_types=1);
if (PHP_SAPI!=='cli') { http_response_code(404); exit; }
require_once __DIR__.'/../api/_lib/common.php';

// Publish directly readable PNGs. Identical icons share a file on disk.
function export_icons(mysqli $db,string $dir): int {
    $db->select_db('EveStaticData');
    $db->query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    $version=$db->query("SELECT version FROM lmVersion_icons")->fetch_row()[0];
    $stamp=$dir.'/release.txt';
    if (is_file($stamp) && file_get_contents($stamp)===$version && is_file($dir.'/34.png')) {
        $db->commit();
        return 0;
    }
    if (!is_dir($dir) && !mkdir($dir,0755,true)) throw new RuntimeException('Cannot create icon directory');
    $links=[];
    foreach ($db->query("SELECT typeID,imageID FROM lmTypeIcons WHERE variant='icon'") as $r)
        $links[(int)$r['imageID']][]=(int)$r['typeID'];
    $count=0;
    $images=$db->query('SELECT id,png FROM lmIconImages',MYSQLI_USE_RESULT);
    while ($row=$images->fetch_assoc()) {
        $ids=$links[$row['id']]??[];
        if (!$ids) continue;
        $primary=null;
        foreach ($ids as $id) {
            $path="$dir/$id.png";
            if (!$primary && is_file($path) && file_get_contents($path)===$row['png']) $primary=$path;
            if ($primary && is_file($path) && fileinode($path)===fileinode($primary)) { $count++; continue; }
            $tmp="$path.next";
            if (is_file($tmp)) unlink($tmp);
            $ok=$primary ? link($primary,$tmp) : file_put_contents($tmp,$row['png'])===strlen($row['png']);
            if (!$ok || !rename($tmp,$path)) throw new RuntimeException('Cannot publish PNG');
            $primary=$path;
            $count++;
        }
    }
    $db->commit();
    if ($count<40000 || !file_put_contents($stamp,$version)) throw new RuntimeException('Incomplete icon cache');
    return $count;
}
