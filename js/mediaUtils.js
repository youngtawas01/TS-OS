import { supabase } from './supabaseClient.js';
import { BUCKETS } from './config.js';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB
const MAX_MEDIA_BYTES = 15 * 1024 * 1024; // 15MB

export async function compressImageFile(file, maxDimension = 1600, quality = 0.84) {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;

  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxDimension || height > maxDimension) {
        if (width > height) {
          height = Math.round((height * maxDimension) / width);
          width = maxDimension;
        } else {
          width = Math.round((width * maxDimension) / height);
          height = maxDimension;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);

      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size >= file.size) {
            resolve(file);
          } else {
            resolve(new File([blob], file.name, { type: 'image/jpeg' }));
          }
        },
        'image/jpeg',
        quality
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

export function detectMediaCategory(file) {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('audio/')) return 'audio';
  return 'document';
}

// 1. Upload Profile Picture -> 'profile-pictures'
export async function uploadProfilePicture(file, userId) {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file for your profile picture.');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error('Profile picture must be under 5MB.');
  }

  const compressed = await compressImageFile(file, 600, 0.88);
  const ext = file.name.split('.').pop() || 'jpg';
  const filePath = `${userId}/avatar-${Date.now()}.${ext}`;

  const { error } = await supabase.storage
    .from(BUCKETS.PROFILE_PICTURES)
    .upload(filePath, compressed, { upsert: true });

  if (error) throw error;

  const { data } = supabase.storage
    .from(BUCKETS.PROFILE_PICTURES)
    .getPublicUrl(filePath);

  return data.publicUrl;
}

// 2. Upload Channel Cover / Avatar -> 'channels'
export async function uploadChannelBanner(file, userId) {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file for the channel banner.');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error('Channel banner must be under 5MB.');
  }

  const compressed = await compressImageFile(file, 1200, 0.85);
  const ext = file.name.split('.').pop() || 'jpg';
  const filePath = `${userId}/channel-${Date.now()}.${ext}`;

  const { error } = await supabase.storage
    .from(BUCKETS.CHANNELS)
    .upload(filePath, compressed, { upsert: true });

  if (error) throw error;

  const { data } = supabase.storage
    .from(BUCKETS.CHANNELS)
    .getPublicUrl(filePath);

  return data.publicUrl;
}

// 3. Upload 24h Discovery Photo -> 'discovery'
export async function uploadDiscoveryPhoto(file, userId) {
  if (!file.type.startsWith('image/')) {
    throw new Error('Only image files are allowed in 24h Discovery.');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error('Discovery photos must be under 5MB.');
  }

  const compressed = await compressImageFile(file);
  const ext = file.name.split('.').pop() || 'jpg';
  const storagePath = `${userId}/${Date.now()}.${ext}`;

  const { error } = await supabase.storage
    .from(BUCKETS.DISCOVERY)
    .upload(storagePath, compressed);

  if (error) throw error;

  const { data } = supabase.storage
    .from(BUCKETS.DISCOVERY)
    .getPublicUrl(storagePath);

  return {
    imageUrl: data.publicUrl,
    storagePath,
  };
}

// 4. Upload Chat File (Images, Audio, PDFs/Docs) -> 'chat file'
export async function uploadChatMedia(file, roomId, userId) {
  const category = detectMediaCategory(file);
  const limit = category === 'image' ? MAX_IMAGE_BYTES : MAX_MEDIA_BYTES;

  if (file.size > limit) {
    throw new Error(
      category === 'image'
        ? 'Images must be under 5MB.'
        : 'Documents and audio files must be under 15MB.'
    );
  }

  const processedFile = category === 'image' ? await compressImageFile(file) : file;
  const ext = file.name.split('.').pop();
  const filePath = `${roomId}/${userId}-${Date.now()}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from(BUCKETS.CHAT_FILES)
    .upload(filePath, processedFile, { upsert: false });

  if (uploadError) throw uploadError;

  // Try public URL first; fall back to signed URL if the bucket is private
  const { data: publicData } = supabase.storage
    .from(BUCKETS.CHAT_FILES)
    .getPublicUrl(filePath);

  let finalUrl = publicData?.publicUrl;
  const { data: signedData } = await supabase.storage
    .from(BUCKETS.CHAT_FILES)
    .createSignedUrl(filePath, 60 * 60 * 24 * 7);

  if (signedData?.signedUrl) {
    finalUrl = signedData.signedUrl;
  }

  return {
    mediaType: category,
    mediaUrl: finalUrl,
    mediaPath: filePath,
    fileName: file.name,
    fileSize: processedFile.size,
  };
}
