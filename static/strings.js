// Arayüzdeki bütün metinler. Ölçülen sayılar buraya yazılmaz, API'den gelir.
export const T = {
  app: "AeroClear",
  pages: "Sayfalar",
  results: "Sonuçlar", model: "Model",

  save: "Kaydet",
  full: "Tam ekran (F)",
  exitFull: "Tam ekrandan çık (Esc)",
  photo: "Fotoğraf",
  photos: "Fotoğraflar",
  before: "Önce",
  after: "Sonra",
  slider: "Önce ve sonra çizgisi",
  sliderValue: (p) => `Yüzde ${p} önce`,
  own: "Yüklenen fotoğraf", ownTile: "Yüklenen",
  upload: "Fotoğraf yükle",
  uploadHint: "Uydu fotoğrafı seç",
  drop: "Fotoğrafı bırak",
  busy: "Temizleniyor…",
  starting: "Açılıyor…",
  close: "Kapat",
  savedAs: (name) => `${name} (temiz).png`,

  // RICE1 numarası ve fotoğrafta görülen yer, ekrandaki sırayla. İlki açılışta gelir.
  places: [
    [34, "Vadi kavşağı"], [175, "Kuru vadiler"], [44, "Dağ sırtı"], [168, "Dere ağı"],
    [35, "Beyaz sırtlar"], [178, "Beyaz düzlük"], [16, "Derin vadi"], [174, "Kıvrılan dere"],
  ],
  place: "Uydu fotoğrafı",

  // Her fotoğrafta aynı üç ölçüm. Bulutsuz fotoğraf gerekmez.
  look: {
    names: { color: "Renk canlılığı", contrast: "Kontrast", edges: "Kenar belirginliği" },
    change: (sign, p) => `${sign}%${p}`,
    huge: "10 kat+",
    note: "Bulutlu hâline göre değişim. Modelin doğruluk ölçümleri Sonuçlar sekmesinde.",
    cropped: "Fotoğraf kare olmadığı için ortası alındı.",
  },
  tones: {
    title: "Fotoğraftaki tonlar",
    wider: "Bulut perdesi tonları birbirine yaklaştırır. Temizlenince yeniden açılırlar.",
    darker: "Bulutun beyazlığı azaldı, tonlar koyuya kaydı.",
    lighter: "Temizlenince tonlar açığa kaydı.",
    clear: "Bulutsuz hâli",
    dark: "Koyu", light: "Açık",
    slider: "Fotoğrafta gösterilecek ton",
    share: (p) => `%${p}`,
  },

  test: {
    title: "Test Sonuçları",
    lead: (n) => `Model, eğitimde kullanılmayan ${n} görüntü çifti üzerinde değerlendirilmiştir. Değerler, bulutsuz referans görüntüye göre hesaplanan ortalamalardır.`,
    metrics: {
      psnr: ["PSNR", "Tepe sinyal-gürültü oranı", "Yüksek değer, daha az piksel hatasını ifade eder.", "dB"],
      ssim: ["SSIM", "Yapısal benzerlik", "1 değeri, referansla tam eşleşmeyi ifade eder.", ""],
      mae: ["MAE", "Ortalama mutlak hata", "Düşük değer, daha az piksel hatasını ifade eder.", ""],
    },
    choose: "Grafikte gösterilen ölçüm",
    chart: (name) => `Görüntü bazında ${name}`,
    note: "Her çubuk bir test görüntüsünü temsil eder. Ana ekrandaki örnekler açık renkle gösterilmiştir.",
    terrain: { 3: "Çöl", 0: "Dağ" }, terrainFallback: "Bölge",
    count: (n) => `${n} görüntü`,
    photo: (id) => `Görüntü ${id}`,
    empty: "Test sonuçları bu bilgisayarda hazırlanmamış.",
  },

  network: {
    title: "Fotoğrafı baştan çizmez, üstüne bir düzeltme ekler.",
    steps: ["Bulutlu fotoğraf", "Düzeltme", "Temizlenmiş fotoğraf"],
    learnTitle: "Nasıl öğrendi?",
    learn: (n) => `Aynı yerin bulutlu ve bulutsuz ${n} fotoğraf çiftine baktı.`,
    best: (end, best) => `Hepsinin üstünden ${end} kez geçti. Her turdan sonra ayrı tuttuğumuz fotoğraflarda denedik. En az hatayı ${best}. turda yaptı, kullandığımız model o turdan.`,
    lossTitle: "Turlar ilerledikçe hata",
    train: "Eğitim fotoğrafları", validation: (n) => `Ayrı tutulan ${n} fotoğraf`, validationPlain: "Ayrı tutulan fotoğraflar",
    epoch: "Tur", epochAt: (n) => `${n}. tur`, error: "Hata (MAE)", chosen: "Kullandığımız",
    insideTitle: "Modelin içi",
    inside: (n) => `${n} parametreli bir U-Net. Fotoğrafı küçültürken genel yapıyı, büyütürken ayrıntıyı yakalar. Bir kutuya tıkla, açık fotoğrafta neye tepki verdiğini gör.`,
    empty: "Model bilgisi yüklenemedi.",
  },
  // U-Net şeması
  unet: {
    diagram: "U-Net şeması",
    encoder: (n) => `Küçültme ${n}`, bottleneck: "En küçük hâli", decoder: (n) => `Büyütme ${n}`,
    correction: "Düzeltme", output: "Temizlenmiş", input: "Bulutlu",
    skip: "ayrıntılar kısa yoldan geçer", residual: "fotoğrafın kendisi düzeltmeye eklenir",
    channels: (n) => `${n} filtre`,
    open: (name) => `${name}: içine bak`,
    mapsText: (k, n) => `Bu adımdaki ${n} filtreden en güçlü ${k} tanesi. Açık yerler tepki verdiği yerler.`,
    channel: (n) => `Filtre ${n}`,
    mapsLoading: "Hesaplanıyor…", mapsWaiting: "Önce bir fotoğraf aç.",
  },

  errors: {
    type: "Bu dosya açılmıyor. PNG ya da JPEG olmalı.",
    broken: "Bu dosya bozuk görünüyor, açılamadı.",
    size: (mb) => `Dosya çok büyük. En fazla ${mb} MB olabilir.`,
    pixels: (million) => `Fotoğraf çok büyük. En fazla ${million} milyon piksel olabilir.`,
    offline: "Program kapanmış görünüyor. Yeniden başlatıp tekrar dene.",
    generic: "Bir şeyler ters gitti. Tekrar dene.",
  },
};
