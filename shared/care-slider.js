// Plant care section photo slider. Photos come from site_settings care_image,
// care_image_2 … care_image_6 (Admin → Homepage Sections → care). With two or
// more photos set, the top photo slides away every 5 seconds and uncovers the next.
(() => {
  const box = document.querySelector(".care-photo");
  if (!box) return;
  let index = 0;
  const photos = () => [...box.querySelectorAll("img")].filter((img) => img.getAttribute("src"));
  setInterval(() => {
    if (document.hidden) return;
    const list = photos();
    box.classList.toggle("is-slider", list.length > 1);
    if (list.length < 2) return;
    const current = list[index % list.length];
    index = (index + 1) % list.length;
    const next = list[index];
    next.loading = "eager";
    box.querySelectorAll("img").forEach((img) => img.classList.remove("is-active", "is-leaving"));
    next.classList.add("is-active");
    current.classList.add("is-leaving");
  }, 5000);
})();
