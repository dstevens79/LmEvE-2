<?php
require_once __DIR__.'/_lib/common.php';
if (session_status()===PHP_SESSION_ACTIVE) session_write_close();
$type=filter_input(INPUT_GET,'type',FILTER_VALIDATE_INT);
$variant=$_GET['variant']??'icon';
if (!$type || $type<1 || $type>2147483647 || !in_array($variant,['icon','bp','bpc','reaction','relic'],true)) {
    http_response_code(400); exit;
}
$db=api_connect([]);
$r=$db->query("SELECT i.png FROM EveStaticData.lmTypeIcons t JOIN EveStaticData.lmIconImages i ON i.id=t.imageID
 WHERE t.typeID=$type AND t.variant IN ('$variant','icon') ORDER BY (t.variant='$variant') DESC LIMIT 1");
$row=$r?$r->fetch_row():null;
if (!$row) {
    header('Cache-Control: public,max-age=300');
    header("Location: https://images.evetech.net/types/$type/$variant?size=64",true,302);
    exit;
}
$etag='"'.sha1($row[0]).'"';
header('Content-Type: image/png');
header('Cache-Control: public,max-age=3600,stale-while-revalidate=86400');
header('ETag: '.$etag);
if (($_SERVER['HTTP_IF_NONE_MATCH']??'')===$etag) { http_response_code(304); exit; }
echo $row[0];
