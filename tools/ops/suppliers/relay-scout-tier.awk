# 输入：CZDS 区文件（按域名排序，同一域名的 NS 行相邻）。输出：tab 分隔 "域名\t档位"，档位 1A/1/2/3。
# 档位定义与依据见 relay-scout-pipeline.sh。停放/默认 NS 清单取自 2026-12-10 对 cloud/fun/online/shop/xyz 区文件的 NS 排名。
BEGIN{FS="[ \t]+"
 n=split("afternic.com verify.hn dns-parking.com onamae-expired.com onamae-expireddomain.com dns-expired.com sedoparking.com parklogic.com abovedomains.com sellvir.com bodis.com parkingcrew.net hugedomains.com dan.com",P," "); for(i=1;i<=n;i++)park[P[i]]=1
 n=split("domaincontrol.com registrar-servers.com googledomains.com porkbun.com name.com worldnic.com dnsowl.com ui-dns.org ui-dns.com ui-dns.de ui-dns.biz bluehost.com domain.com wixdns.net share-dns.com share-dns.net rzone.de dnsip.com turkticaret.net reg.ru namecheaphosting.com",D," "); for(i=1;i<=n;i++)def[D[i]]=1
 n=split("hichina.com alidns.com dnspod.net spaceship.net",A," "); for(i=1;i<=n;i++)pri[A[i]]=1}
function flush(){ if(name!=""){ print name "\t" (t1a?"1A":(t1?"1":(t2?"2":"3"))) } }
tolower($4)=="ns"{ nm=tolower($1); sub(/\.$/,"",nm); if(nm!=name){flush(); name=nm; t1=0; t1a=0; t2=0}
  h=tolower($5); sub(/\.$/,"",h); k=split(h,a,"."); s=a[k-1]"."a[k]
  if(s in park){} else if(s in def){t2=1} else {t1=1; if(s in pri)t1a=1} }
END{flush()}
