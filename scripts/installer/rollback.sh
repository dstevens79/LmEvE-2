# Only the site switch and Apache configuration are transactional.
cleanup(){
  set +e
  if [[ ${committed:-0} != 1 && -n ${scratch:-} ]]; then
    if [[ ${switched:-0} == 1 ]]; then mv -T "$dest" "$work/site"; fi
    if [[ -n ${work:-} && -d $work/previous && ! -e $dest ]]; then mv -T "$work/previous" "$dest"; fi
    if [[ ${changed:-0} == 1 ]]; then
      if [[ -f $scratch/site.old ]]; then cp -p "$scratch/site.old" "$vhost"; else rm -f "$vhost"; fi
      if [[ $site_enabled == No ]]; then a2dissite lmeve2; fi
      if [[ $welcome == Yes ]]; then a2ensite 000-default; fi
      apache2ctl configtest && systemctl reload apache2
    fi
  fi
  if [[ ${work:-} == /var/www/.lmeve-stage.???????? ]]; then
    if [[ -d $work/previous ]]; then
      printf 'Previous deployment retained for recovery: %s/previous\n' "$work"
    else
      rm -rf -- "$work"
    fi
  fi
  if [[ ${scratch:-} == /tmp/lmeve-config.???????? ]]; then rm -rf -- "$scratch"; fi
  return 0
}
