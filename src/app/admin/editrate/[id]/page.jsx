"use client"

import React, { useState, useEffect } from 'react'
import Navbar from '../../../components/Navbar'
import Footer from '../../../components/Footer'
import Link from 'next/link'
import Container from '../../../components/Container'
import { useSession } from 'next-auth/react'
import { redirect, useParams } from 'next/navigation'
import { useRouter } from 'next/navigation'

function EditPage() {

    const { data: session } = useSession();
    if (!session) redirect(`${process.env.NEXT_PUBLIC_BASE_PATH || ""}/login`);

    const { id } = useParams();
    const [back, setBack] = useState((process.env.NEXT_PUBLIC_BASE_PATH || "") + "/admin/rateadmin");

    const [postData, setPostData] = useState("");

    // New data of post
    const [newTitle, setNewTitle] = useState("");
    const [newContent, setNewContent] = useState("");
    const [newBuyLaos, setNewBuyLaos] = useState("");
    const [newSellLaos, setNewSellLaos] = useState("");

    const router = useRouter();

    const getPostById = async (id) => {
        try {
            const res = await fetch(`${process.env.NEXT_PUBLIC_BASE_PATH || ""}/api/posts/${id}`, {
                method: "GET",
                cache: "no-store"
            })

            if (!res.ok) {
                throw new Error("Failed to fetch post");
            }

            const data = await res.json();
            console.log("Edit post: ", data);
            setPostData(data);

        } catch(error) {
            console.log(error);
        }
    }

    useEffect(() => {
        const code = new URLSearchParams(window.location.search).get("branch");
        if (code) setBack((process.env.NEXT_PUBLIC_BASE_PATH || "") + "/admin/rateadmin?branch=" + encodeURIComponent(code));
        getPostById(id)
    }, [id])

    const handleSubmit = async (e) => {
        e.preventDefault();

        // ใช้ค่าจาก postData ถ้า input ยังว่างอยู่
        const updatedTitle = newTitle || postData.post?.title;
        const updatedContent = newContent || postData.post?.content;
        const updatedBuyLaos = newBuyLaos || postData.post?.buylaos;
        const updatedSellLaos = newSellLaos || postData.post?.selllaos;

        try {
          const res = await fetch(`${process.env.NEXT_PUBLIC_BASE_PATH || ""}/api/posts/${id}`, {
            method: "PUT",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              newTitle: updatedTitle,
              newContent: updatedContent,
              newBuyLaos: updatedBuyLaos,
              newSellLaos: updatedSellLaos
            })
          });

          if (!res.ok) {
            throw new Error("Failed to update post");
          }

          router.refresh();
          router.push(back);

        } catch (error) {
          console.log(error);
        }
      };

  return (
    <Container>
        <Navbar />
            <div className='flex-grow'>
                <div className='container mx-auto shadow-xl my-10 p-10 rounded-xl'>
                    <Link href={back} className='bg-gray-500 inline-block text-white border py-2 px-3 rounded my-2'>กลับ</Link>
                    <hr className='my-3' />
                    <h3 className='text-xl'>แก้ไขข้อมูลสกุลเงินและเรทลาว (ใช้ร่วมกันทุกสาขา)</h3>
                    <form onSubmit={handleSubmit}>
                        <span>สกุลเงิน</span>
                        <input type="text" className='w-[300px] block bg-gray-200 border py-2 px-3 rounded text-lg my-2'
                            placeholder={postData.post?.title} onChange={(e) => setNewTitle(e.target.value)} value={newTitle} />
                        <span>ชนิดธนบัตร</span>
                        <input type="text" className='w-[300px] block bg-gray-200 border py-2 px-3 rounded text-lg my-2'
                            placeholder={postData.post?.content} onChange={(e) => setNewContent(e.target.value)} value={newContent} />
                        <span>เรทซื้อลาว</span>
                        <input type="text" className='w-[300px] block bg-gray-200 border py-2 px-3 rounded text-lg my-2'
                            placeholder={postData.post?.buylaos} onChange={(e) => setNewBuyLaos(e.target.value)} value={newBuyLaos} />
                        <span>เรทขายลาว</span>
                        <input type="text" className='w-[300px] block bg-gray-200 border py-2 px-3 rounded text-lg my-2'
                            placeholder={postData.post?.selllaos} onChange={(e) => setNewSellLaos(e.target.value)} value={newSellLaos} />
                        <button type='submit' name='update' className='bg-green-500 text-white border py-2 px-3 rounded text-lg my-2'>บันทึกข้อมูล</button>
                    </form>
                </div>
            </div>
        <Footer />
    </Container>
  )
}

export default EditPage
