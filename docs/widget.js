/* Widget horaires TXIK TXAK : logique de recherche. Hébergé sur GitHub Pages, appelé par txiktxak.fr. */
(function () {
  var root = document.getElementById('txh');
  if (!root) return;
  var BASE = root.getAttribute('data-base');   // en production : adresse GitHub Pages
  var JOURS_MAX = 2;                            // profondeur de recherche en mois
  var el = function (id) { return document.getElementById(id); };
  var fDate = el('txh-date'), fLigne = el('txh-ligne'), fDir = el('txh-dir'), fArret = el('txh-arret');
  var statut = el('txh-statut'), resultat = el('txh-resultat'), source = el('txh-source');
  var index = null, ligne = null, cache = {};
  var fmtJour = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  function jourFr(d) { return fmtJour.format(d).replace(/ 1 /, ' 1er '); }   // « 1er janvier »

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function iso(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function jourNum(s) { var p = s.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000; }
  function heure(m) { var h = Math.floor(m / 60) % 24; return h + ' h ' + String(m % 60).padStart(2, '0'); }
  function options(sel, items, vide) {
    sel.innerHTML = '<option value="">' + esc(vide) + '</option>' + items;
  }
  function charger(url) {
    if (cache[url]) return Promise.resolve(cache[url]);
    return fetch(BASE + url).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (j) { cache[url] = j; return j; });
  }
  function effacer() { resultat.innerHTML = ''; }
  function erreurChamp(sel, msg) {
    var p = el(sel.id + '-err'), aide = el(sel.id + '-aide');
    var desc = (msg ? p.id + ' ' : '') + (aide ? aide.id : '');
    if (msg) { p.textContent = msg; p.hidden = false; sel.setAttribute('aria-invalid', 'true'); }
    else { p.hidden = true; p.textContent = ''; sel.removeAttribute('aria-invalid'); }
    if (desc.trim()) sel.setAttribute('aria-describedby', desc.trim()); else sel.removeAttribute('aria-describedby');
  }

  // 1. Chargement de l'index : dates et lignes
  charger('index.json').then(function (idx) {
    index = idx;
    var auj = new Date(), fin = new Date(auj.getFullYear(), auj.getMonth() + JOURS_MAX, auj.getDate());
    var dates = '', d = new Date(auj.getFullYear(), auj.getMonth(), auj.getDate()), n = 0;
    for (; d <= fin; d.setDate(d.getDate() + 1)) {
      var v = iso(d);
      if (v < idx.valide_du || v > idx.valide_au) continue;
      var libelle = jourFr(d);
      if (n === 0 && v === iso(auj)) libelle = "Aujourd'hui, " + libelle;
      else if (n === 1 && v === iso(new Date(auj.getFullYear(), auj.getMonth(), auj.getDate() + 1))) libelle = 'Demain, ' + libelle;
      dates += '<option value="' + v + '">' + esc(libelle) + '</option>';
      n++;
    }
    if (!n) { statut.textContent = "Aucun horaire n'est disponible pour les prochaines semaines."; return; }
    fDate.innerHTML = dates; fDate.disabled = false;

    var groupes = {};
    idx.lignes.forEach(function (l) { (groupes[l.groupe] = groupes[l.groupe] || []).push(l); });
    var noms = { 'LITTORAL': 'Réseau Littoral', 'RETRO-LITTORAL': 'Réseau Rétro-littoral' };
    var html = Object.keys(groupes).map(function (g) {
      return '<optgroup label="' + esc(noms[g] || g || 'Autres lignes') + '">' + groupes[g].map(function (l) {
        return '<option value="' + esc(l.id) + '">Ligne ' + esc(l.numero) + ' : ' + esc(l.nom) + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
    options(fLigne, html, 'Choisissez une ligne'); fLigne.disabled = false;

    var v = idx.version_flux ? ' (version du ' + idx.version_flux.split('-')[0] + ')' : '';
    source.textContent = 'Horaires théoriques issus des données ouvertes du réseau TXIK TXAK' + v + '. Les perturbations et travaux ne sont pas pris en compte.';
  }).catch(function () {
    statut.textContent = 'Les horaires sont momentanément indisponibles. Veuillez réessayer plus tard.';
  });

  // 2. Ligne choisie : chargement du fichier de la ligne, directions
  fLigne.addEventListener('change', function () {
    effacer(); erreurChamp(fLigne);
    ligne = null;
    options(fDir, '', "Choisissez d'abord une ligne"); fDir.disabled = true; erreurChamp(fDir);
    options(fArret, '', "Choisissez d'abord une direction"); fArret.disabled = true; erreurChamp(fArret);
    var info = index && index.lignes.filter(function (l) { return l.id === fLigne.value; })[0];
    if (!info) return;
    statut.textContent = 'Chargement de la ligne…';
    charger(info.fichier).then(function (l) {
      if (fLigne.value !== info.id) return;
      ligne = l; statut.textContent = '';
      options(fDir, l.directions.map(function (d, i) {
        return '<option value="' + i + '">Vers ' + esc(d.nom) + '</option>';
      }).join(''), 'Choisissez une direction');
      fDir.disabled = false;
    }).catch(function () { statut.textContent = 'Impossible de charger cette ligne. Veuillez réessayer.'; });
  });

  // 3. Direction choisie : arrêts dans l'ordre du parcours
  fDir.addEventListener('change', function () {
    effacer(); erreurChamp(fDir);
    options(fArret, '', "Choisissez d'abord une direction"); fArret.disabled = true; erreurChamp(fArret);
    if (!ligne || fDir.value === '') return;
    options(fArret, ligne.directions[+fDir.value].arrets.map(function (a, i) {
      return '<option value="' + i + '">' + esc(a.nom) + (a.commune ? ' (' + esc(a.commune) + ')' : '') + (a.acc === 1 ? ', accessible' : '') + '</option>';
    }).join(''), 'Choisissez un arrêt');
    fArret.disabled = false;
  });
  fArret.addEventListener('change', function () { effacer(); erreurChamp(fArret); });
  fDate.addEventListener('change', function () { effacer(); erreurChamp(fDate); });

  // Accessibilité de l'arrêt, avec les arrêts accessibles les plus proches sur le parcours
  function accesArret(dir, ia) {
    var a = dir.arrets[ia];
    if (a.acc === 1) return '<strong>Arrêt accessible</strong> aux personnes en fauteuil roulant.';
    var txt = a.acc === 2 ? "<strong>Arrêt non accessible</strong> aux personnes en fauteuil roulant."
      : "<strong>Accessibilité de l'arrêt non renseignée.</strong>";
    var nom = function (x) { return esc(x.nom) + (x.commune && x.commune !== a.commune ? ' (' + esc(x.commune) + ')' : ''); };
    var av = null, ap = null, i;
    for (i = ia - 1; i >= 0; i--) if (dir.arrets[i].acc === 1) { av = dir.arrets[i]; break; }
    for (i = ia + 1; i < dir.arrets.length; i++) if (dir.arrets[i].acc === 1) { ap = dir.arrets[i]; break; }
    if (av || ap) {
      txt += ' Arrêts accessibles les plus proches sur ce parcours : ' +
        (av ? nom(av) + ' (avant)' : '') + (av && ap ? ' et ' : '') + (ap ? nom(ap) + ' (après)' : '') + '.';
    }
    return txt;
  }

  // 4. Recherche
  el('txh-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var manque = null;
    [[fDate, 'Choisissez une date.'], [fLigne, 'Choisissez une ligne.'], [fDir, 'Choisissez une direction.'], [fArret, 'Choisissez un arrêt.']]
      .forEach(function (c) {
        if (c[0].value === '' || c[0].disabled) { erreurChamp(c[0], c[1]); if (!manque) manque = c[0]; }
        else erreurChamp(c[0]);
      });
    if (manque) { (manque.disabled ? fLigne : manque).focus(); return; }

    var dir = ligne.directions[+fDir.value], ia = +fArret.value, arret = dir.arrets[ia];
    var k = jourNum(fDate.value) - jourNum(ligne.debut);
    var passages = dir.courses.filter(function (c) {
      return c.t[ia] != null && ligne.services[c.s].charAt(k) === '1';
    }).map(function (c) { return { m: c.t[ia] }; }).sort(function (x, y) { return x.m - y.m; })
      .filter(function (p, i, tab) { return i === 0 || p.m !== tab[i - 1].m; });   // renforts à la même minute : un seul passage affiché

    var jour = jourFr(new Date(fDate.value + 'T12:00:00'));
    var titre = 'Ligne ' + ligne.numero + ' vers ' + dir.nom + ', arrêt ' + arret.nom + (arret.commune ? ' (' + arret.commune + ')' : '');
    var html = '<h3 class="txh-res-titre" id="txh-res-titre" tabindex="-1">' + esc(titre) + '</h3>';
    html += '<p class="txh-resume txh-acces">' + accesArret(dir, ia) + '</p>';

    if (!passages.length) {
      html += '<p class="txh-resume">Aucun passage à cet arrêt le ' + esc(jour) + '.</p>';
    } else {
      var premier = passages[0].m, dernier = passages[passages.length - 1].m;
      html += '<p class="txh-resume">Le ' + esc(jour) + ' : ' + passages.length + ' passage' + (passages.length > 1 ? 's' : '') +
        ', de ' + heure(premier) + ' à ' + heure(dernier) + (dernier >= 1440 ? ' (nuit suivante)' : '') + '.</p>';

      var parHeure = [];
      passages.forEach(function (p) {
        var h = Math.floor(p.m / 60), last = parHeure[parHeure.length - 1];
        if (!last || last.h !== h) parHeure.push(last = { h: h, l: [] });
        last.l.push(p);
      });
      html += '<table><caption>Horaires de passage le ' + esc(jour) + '</caption>' +
        '<thead><tr><th scope="col">Heure</th><th scope="col">Passages</th></tr></thead><tbody>' +
        parHeure.map(function (g) {
          return '<tr><th scope="row">' + (g.h % 24) + ' h' + (g.h >= 24 ? ' (nuit)' : '') + '</th><td>' +
            g.l.map(function (p) {
              return heure(p.m).replace(/ /g, '\u00a0');   // espaces insécables : un horaire n'est jamais coupé
            }).join(', ') + '</td></tr>';   // un seul texte par cellule : lu d'un trait, virgules comme pauses
        }).join('') + '</tbody></table>';
    }
    resultat.innerHTML = html;
    el('txh-res-titre').focus();
  });
})();
