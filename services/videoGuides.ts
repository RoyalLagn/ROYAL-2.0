import { supabase } from "@/services/supabase";
import { guideVideoSource, type GuideAudience } from "@/lib/videoGuides";

export type VideoGuide = {
  id: string;
  audience: GuideAudience;
  title: string;
  video_url: string;
  sort_order: number;
  updated_at: string;
};

export type VideoGuideInput = { id?: string; title: string; videoUrl: string };

function validateGuide(input: VideoGuideInput) {
  const title = input.title.trim();
  const videoUrl = input.videoUrl.trim();
  if (!title || title.length > 120) throw new Error("Enter a video title of up to 120 characters.");
  if (!videoUrl) throw new Error(`Add a YouTube URL for “${title}”.`);
  const source = guideVideoSource(videoUrl);
  if (!source || !source.url.startsWith("https://www.youtube-nocookie.com/embed/")) {
    throw new Error("Enter a valid YouTube video URL.");
  }
  return { title, videoUrl };
}

export const VideoGuideService = {
  async list(audience: GuideAudience) {
    const { data, error } = await supabase
      .from("video_guides")
      .select("id,audience,title,video_url,sort_order,updated_at")
      .eq("audience", audience)
      .order("sort_order", { ascending: true })
      .order("updated_at", { ascending: true });
    if (error) throw error;
    return (data || []) as VideoGuide[];
  },

  async saveAll(audience: GuideAudience, inputs: VideoGuideInput[]) {
    if (!inputs.length) return [];
    const normalized = inputs.map(validateGuide);
    const saved: VideoGuide[] = [];
    for (let index = 0; index < inputs.length; index += 1) {
      const input = inputs[index];
      const values = {
        audience,
        title: normalized[index].title,
        video_url: normalized[index].videoUrl,
        sort_order: index,
        updated_at: new Date().toISOString(),
      };
      const query = input.id
        ? supabase.from("video_guides").update(values).eq("id", input.id)
        : supabase.from("video_guides").insert(values);
      const { data, error } = await query.select("id,audience,title,video_url,sort_order,updated_at").single();
      if (error) throw error;
      saved.push(data as VideoGuide);
    }
    return saved;
  },

  async remove(id: string) {
    const { error } = await supabase.from("video_guides").delete().eq("id", id);
    if (error) throw error;
  },
};
