import { AI_MODELS, aiGatewayFetch } from "../_shared/aiModels.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { prompt, phrase } = await req.json();

    if (!prompt) {
      throw new Error("Prompt is required");
    }

    // If phrase is provided, this is a word art generation request
    const isWordArt = !!phrase;

    let enhancedPrompt: string;
    
    if (isWordArt) {
      // Word art generation - focused on the text/phrase
      enhancedPrompt = `Create decorative word art with the phrase "${phrase}" in fun, bold BLOCK LETTERS. 

Style requirements:
- Large, thick-outlined letters (hollow/outline style, ready to be colored in)
- Black outlines on pure white background
- Letters should be the main focus and fill most of the image
- Playful, greeting card typography style
- Add small decorative elements around the letters (stars, hearts, swirls, etc.)
- Portrait orientation (taller than wide)
- NO filled colors, just clean black outlines
- The text must be clearly readable`;
    } else {
      // Card design generation - NO text, just artwork
      enhancedPrompt = `Create a greeting card design in PORTRAIT orientation with a standard card aspect ratio (2.5:3.5, like a playing card or greeting card). The image should be taller than it is wide. 

Design: ${prompt}

CRITICAL REQUIREMENTS:
- NO TEXT, NO WORDS, NO LETTERS, NO CAPTIONS anywhere in the image
- This is ONLY the artwork/illustration - users will add their own text separately
- Clean line art suitable for coloring (black outlines on white background)
- Bold, clear outlines
- No filled colors, just outlines
- Whimsical, friendly cartoon style
- Subject should fill most of the image`;
    }


    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) {
      throw new Error("LOVABLE_API_KEY is not configured");
    }

    console.log(`Generating card design: ${prompt}`);

    const response = await aiGatewayFetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: AI_MODELS.image,
        messages: [
          {
            role: "user",
            content: enhancedPrompt,
          },
        ],
        modalities: ["image", "text"],
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("AI gateway error:", response.status, errorText);
      
      if (response.status === 429) {
        return new Response(
          JSON.stringify({ error: "Rate limits exceeded, please try again later." }),
          { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (response.status === 402) {
        return new Response(
          JSON.stringify({ error: "AI credits exhausted. Please add credits to continue." }),
          { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      
      throw new Error(`AI gateway error: ${response.status}`);
    }

    const data = await response.json();
    console.log("AI response received");
    
    // Extract base64 image from response
    const imageData = data.choices?.[0]?.message?.images?.[0]?.image_url?.url;

    if (!imageData) {
      console.error("No image in response:", JSON.stringify(data));
      throw new Error("No image generated");
    }

    // Upload to Supabase storage
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Convert base64 to blob
    const base64Data = imageData.replace(/^data:image\/\w+;base64,/, "");
    const imageBuffer = Uint8Array.from(atob(base64Data), c => c.charCodeAt(0));

    const fileName = `card-designs/${Date.now()}.png`;
    const { error: uploadError } = await supabase.storage
      .from("app-assets")
      .upload(fileName, imageBuffer, {
        contentType: "image/png",
        upsert: false,
      });

    if (uploadError) {
      console.error("Upload error:", uploadError);
      throw uploadError;
    }

    const { data: urlData } = supabase.storage
      .from("app-assets")
      .getPublicUrl(fileName);

    console.log("Card design uploaded successfully:", urlData.publicUrl);

    return new Response(
      JSON.stringify({ imageUrl: urlData.publicUrl }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Error generating card design:", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
